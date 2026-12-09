var LANGUAGE_NAMES = {
  "auto": "Auto",
  "zh-Hans": "Simplified Chinese",
  "zh-Hant": "Traditional Chinese",
  "yue": "Cantonese",
  "en": "English",
  "ja": "Japanese",
  "ko": "Korean",
  "fr": "French",
  "de": "German",
  "es": "Spanish",
  "it": "Italian",
  "ru": "Russian",
  "pt": "Portuguese",
  "pt-pt": "Portuguese (Portugal)",
  "pt-br": "Portuguese (Brazil)",
  "nl": "Dutch",
  "pl": "Polish",
  "ar": "Arabic",
  "bg": "Bulgarian",
  "cs": "Czech",
  "da": "Danish",
  "el": "Greek",
  "et": "Estonian",
  "fi": "Finnish",
  "he": "Hebrew",
  "hi": "Hindi",
  "hr": "Croatian",
  "hu": "Hungarian",
  "id": "Indonesian",
  "ms": "Malay",
  "no": "Norwegian",
  "ro": "Romanian",
  "sk": "Slovak",
  "sl": "Slovenian",
  "sv": "Swedish",
  "th": "Thai",
  "tr": "Turkish",
  "uk": "Ukrainian",
  "vi": "Vietnamese"
};

function supportLanguages() {
  return [
    "auto",
    "zh-Hans",
    "zh-Hant",
    "yue",
    "en",
    "ja",
    "ko",
    "fr",
    "de",
    "es",
    "it",
    "ru",
    "pt",
    "pt-pt",
    "pt-br",
    "nl",
    "pl",
    "ar",
    "bg",
    "cs",
    "da",
    "el",
    "et",
    "fi",
    "he",
    "hi",
    "hr",
    "hu",
    "id",
    "ms",
    "no",
    "ro",
    "sk",
    "sl",
    "sv",
    "th",
    "tr",
    "uk",
    "vi"
  ];
}

function pluginTimeoutInterval() {
  return clampInt($option.timeout, 120, 30, 300);
}

function pluginValidate(completion) {
  var model = resolveModel();
  var url = normalizeBaseUrl(getOptionString("baseUrl", "http://127.0.0.1:8000/v1")) + "/models";

  $http.request({
    method: "GET",
    url: url,
    header: makeHeaders(false),
    timeout: 10,
    handler: function(resp) {
      if (resp.error) {
        completion({
          result: false,
          error: makeError("network", "无法连接 oMLX: " + getHttpErrorMessage(resp), resp)
        });
        return;
      }
      if (!resp.response || resp.response.statusCode < 200 || resp.response.statusCode >= 300) {
        completion({
          result: false,
          error: makeError("network", "oMLX /models 返回异常状态码", resp)
        });
        return;
      }
      if (!model) {
        completion({
          result: false,
          error: makeError("param", "请先填写 Model ID。可从 oMLX Admin 或 /v1/models 获取。", resp.data)
        });
        return;
      }
      if (!hasModel(resp.data, model)) {
        completion({
          result: false,
          error: makeError("param", "当前 oMLX /models 未找到该模型: " + model, resp.data)
        });
        return;
      }
      runSpeedTest(model, function(test) {
        if (test.error) {
          completion({
            result: false,
            error: test.error
          });
          return;
        }
        $log.info(test.report);
        completion({
          result: true,
          message: test.report,
          addition: test.metrics
        });
      });
    }
  });
}

function translate(query, completion) {
  var model = resolveModel();
  if (!model) {
    complete(query, completion, {
      error: makeError("param", "请在插件设置中填写 oMLX Model ID。", null)
    });
    return;
  }

  if (isSpeedTestQuery(query.text)) {
    runSpeedTest(model, function(test) {
      if (test.error) {
        complete(query, completion, { error: test.error });
        return;
      }
      complete(query, completion, {
        result: {
          toParagraphs: [test.report],
          from: normalizeSourceLanguage(query),
          to: normalizeTargetLanguage(query) || "zh-Hans",
          raw: test.metrics
        }
      });
    });
    return;
  }

  var to = normalizeTargetLanguage(query);
  if (!to || to === "auto") {
    complete(query, completion, {
      error: makeError("unsupportedLanguage", "目标语言不能为 auto。", query)
    });
    return;
  }

  var body;
  try {
    body = makeChatBody(query, model, to);
  } catch (err) {
    complete(query, completion, {
      error: makeError("param", err.message || String(err), null)
    });
    return;
  }

  var useStream = getOptionString("stream", "yes") !== "no" && typeof query.onStream === "function";
  body.stream = useStream;
  if (useStream && getOptionString("includeUsage", "yes") !== "no") {
    body.stream_options = body.stream_options || {};
    body.stream_options.include_usage = true;
  }

  if (useStream) {
    streamTranslate(query, completion, body, to);
  } else {
    requestTranslate(query, completion, body, to);
  }
}

function requestTranslate(query, completion, body, to) {
  $http.request({
    method: "POST",
    url: normalizeBaseUrl(getOptionString("baseUrl", "http://127.0.0.1:8000/v1")) + "/chat/completions",
    header: makeHeaders(true),
    body: body,
    timeout: pluginTimeoutInterval(),
    cancelSignal: query.cancelSignal,
    handler: function(resp) {
      if (resp.error) {
        complete(query, completion, {
          error: makeError("network", "调用 oMLX 失败: " + getHttpErrorMessage(resp), resp)
        });
        return;
      }
      if (!resp.response || resp.response.statusCode < 200 || resp.response.statusCode >= 300) {
        complete(query, completion, {
          error: makeError("network", "oMLX 返回异常状态码: " + (resp.response ? resp.response.statusCode : "unknown"), resp.data)
        });
        return;
      }

      var message = resp.data && resp.data.choices && resp.data.choices[0] && resp.data.choices[0].message;
      var text = message && message.content ? message.content : "";
      var reasoning = message && message.reasoning_content ? message.reasoning_content : "";
      if (!text && !reasoning) {
        complete(query, completion, {
          error: makeError("api", "oMLX 响应中没有可用翻译内容。", resp.data)
        });
        return;
      }
      complete(query, completion, {
        result: makeResult(text, reasoning, query, to, resp.data)
      });
    }
  });
}

function streamTranslate(query, completion, body, to) {
  var content = "";
  var reasoning = "";
  var buffer = "";
  var lastRaw = null;

  $http.streamRequest({
    method: "POST",
    url: normalizeBaseUrl(getOptionString("baseUrl", "http://127.0.0.1:8000/v1")) + "/chat/completions",
    header: makeHeaders(true),
    body: body,
    timeout: pluginTimeoutInterval(),
    cancelSignal: query.cancelSignal,
    streamHandler: function(stream) {
      buffer += stream.text || "";
      var parsed = consumeSSEBuffer(buffer);
      buffer = parsed.rest;
      for (var i = 0; i < parsed.events.length; i++) {
        var eventText = parsed.events[i];
        if (eventText === "[DONE]") {
          continue;
        }
        try {
          var eventObj = JSON.parse(eventText);
          lastRaw = eventObj;
          var choice = eventObj.choices && eventObj.choices[0];
          var delta = choice && choice.delta ? choice.delta : {};
          if (delta.reasoning_content) {
            reasoning += delta.reasoning_content;
          }
          if (delta.content) {
            content += delta.content;
          }
          if (content || reasoning) {
            query.onStream(makeResult(content, reasoning, query, to, eventObj));
          }
        } catch (err) {
          $log.error("Failed to parse oMLX stream event: " + eventText);
        }
      }
    },
    handler: function(resp) {
      if (resp.error) {
        complete(query, completion, {
          error: makeError("network", "调用 oMLX 流式接口失败: " + getHttpErrorMessage(resp), resp)
        });
        return;
      }
      if (!resp.response || resp.response.statusCode < 200 || resp.response.statusCode >= 300) {
        complete(query, completion, {
          error: makeError("network", "oMLX 流式接口返回异常状态码: " + (resp.response ? resp.response.statusCode : "unknown"), resp)
        });
        return;
      }
      if (!content && !reasoning) {
        complete(query, completion, {
          error: makeError("api", "oMLX 流式响应中没有可用翻译内容。", lastRaw)
        });
        return;
      }
      complete(query, completion, {
        result: makeResult(content, reasoning, query, to, lastRaw)
      });
    }
  });
}

function makeChatBody(query, model, to) {
  var from = normalizeSourceLanguage(query);
  var fromName = languageName(from);
  var toName = languageName(to);
  var instruction = [
    "Translate from " + fromName + " to " + toName + ".",
    "Return only the translated text.",
    "Do not add explanations, notes, quote marks, or alternative translations."
  ].join("\n");

  var body = {
    model: model,
    messages: [
      {
        role: "system",
        content: getOptionString("systemPrompt", "You are a precise translation engine.")
      },
      {
        role: "user",
        content: instruction + "\n\nText:\n" + query.text
      }
    ],
    temperature: clampFloat($option.temperature, 0.2, 0, 2),
    max_tokens: clampInt($option.maxTokens, 2048, 1, 200000)
  };

  var extra = getOptionString("extraBody", "");
  if (extra) {
    var extraObj = JSON.parse(extra);
    for (var key in extraObj) {
      if (Object.prototype.hasOwnProperty.call(extraObj, key) && key !== "messages" && key !== "stream") {
        body[key] = extraObj[key];
      }
    }
  }
  return body;
}

function runSpeedTest(model, done) {
  var startedAt = new Date().getTime();
  var body = {
    model: model,
    messages: [
      {
        role: "system",
        content: "You are a speed test endpoint. Answer in one concise sentence."
      },
      {
        role: "user",
        content: "Say this exact meaning in Chinese: oMLX model speed test completed successfully."
      }
    ],
    temperature: 0,
    max_tokens: 96,
    stream: false
  };

  $http.request({
    method: "POST",
    url: normalizeBaseUrl(getOptionString("baseUrl", "http://127.0.0.1:8000/v1")) + "/chat/completions",
    header: makeHeaders(true),
    body: body,
    timeout: pluginTimeoutInterval(),
    handler: function(resp) {
      var endedAt = new Date().getTime();
      var elapsedMs = Math.max(1, endedAt - startedAt);
      if (resp.error) {
        done({
          error: makeError("network", "测速请求失败: " + getHttpErrorMessage(resp), resp)
        });
        return;
      }
      if (!resp.response || resp.response.statusCode < 200 || resp.response.statusCode >= 300) {
        done({
          error: makeError("network", "测速请求返回异常状态码: " + (resp.response ? resp.response.statusCode : "unknown"), resp.data)
        });
        return;
      }

      var message = resp.data && resp.data.choices && resp.data.choices[0] && resp.data.choices[0].message;
      var text = message && message.content ? message.content : "";
      var usage = resp.data && resp.data.usage ? resp.data.usage : {};
      var completionTokens = numberOrZero(usage.completion_tokens);
      var promptTokens = numberOrZero(usage.prompt_tokens);
      var totalTokens = numberOrZero(usage.total_tokens);
      var elapsedSeconds = elapsedMs / 1000;
      var estimatedTokens = completionTokens || Math.max(1, Math.round(text.length / 2));
      var metrics = {
        model: model,
        latency_ms: elapsedMs,
        latency_s: roundNumber(elapsedSeconds, 3),
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: totalTokens,
        output_tokens_per_second: roundNumber(estimatedTokens / elapsedSeconds, 2),
        chars_per_second: roundNumber(text.length / elapsedSeconds, 2),
        usage_exact: !!completionTokens,
        response_preview: text
      };
      done({
        metrics: metrics,
        report: formatSpeedReport(metrics)
      });
    }
  });
}

function formatSpeedReport(metrics) {
  var tokenLabel = metrics.usage_exact ? "输出 token/s" : "估算输出 token/s";
  return [
    "oMLX 模型测试成功",
    "模型: " + metrics.model,
    "耗时: " + metrics.latency_s + "s",
    "Prompt tokens: " + (metrics.prompt_tokens || "N/A"),
    "Completion tokens: " + (metrics.completion_tokens || "N/A"),
    "Total tokens: " + (metrics.total_tokens || "N/A"),
    tokenLabel + ": " + metrics.output_tokens_per_second,
    "字符/s: " + metrics.chars_per_second,
    "输出预览: " + (metrics.response_preview || "(empty)")
  ].join("\n");
}

function makeResult(text, reasoning, query, to, raw) {
  var result = {
    toParagraphs: [text || ""],
    from: normalizeSourceLanguage(query),
    to: to,
    raw: raw || {}
  };
  if (reasoning) {
    result.thinkInfo = { content: reasoning };
  } else if (getOptionString("splitThinkTag", "yes") !== "no") {
    result.thinkInfo = { splitThinkTag: true };
  }
  return result;
}

function makeHeaders(hasJsonBody) {
  var headers = {};
  if (hasJsonBody) {
    headers["Content-Type"] = "application/json";
  }
  var apiKey = getOptionString("apiKey", "");
  if (apiKey) {
    headers.Authorization = "Bearer " + apiKey;
  }
  return headers;
}

function resolveModel() {
  var preset = getOptionString("modelPreset", "custom");
  if (preset && preset !== "custom") {
    return preset;
  }
  return getOptionString("model", "");
}

function complete(query, completion, payload) {
  if (query && typeof query.onCompletion === "function") {
    query.onCompletion(payload);
  } else if (typeof completion === "function") {
    completion(payload);
  }
}

function consumeSSEBuffer(text) {
  var events = [];
  var parts = text.split(/\r?\n\r?\n/);
  var rest = parts.pop();
  for (var i = 0; i < parts.length; i++) {
    var lines = parts[i].split(/\r?\n/);
    var dataLines = [];
    for (var j = 0; j < lines.length; j++) {
      if (lines[j].indexOf("data:") === 0) {
        dataLines.push(trim(lines[j].slice(5)));
      }
    }
    if (dataLines.length > 0) {
      events.push(dataLines.join("\n"));
    }
  }
  return { events: events, rest: rest };
}

function normalizeBaseUrl(url) {
  url = getOptionStringValue(url, "http://127.0.0.1:8000/v1");
  while (url.length > 1 && url.charAt(url.length - 1) === "/") {
    url = url.slice(0, -1);
  }
  return url;
}

function normalizeSourceLanguage(query) {
  if (query.from && query.from !== "auto") {
    return query.from;
  }
  return query.detectFrom || "auto";
}

function normalizeTargetLanguage(query) {
  if (query.to && query.to !== "auto") {
    return query.to;
  }
  return query.detectTo || query.to;
}

function isSpeedTestQuery(text) {
  var value = trim(text || "").toLowerCase();
  return value === "/omlx-test" || value === "omlx:test" || value === "/test-omlx";
}

function languageName(code) {
  return LANGUAGE_NAMES[code] || code;
}

function getOptionString(key, fallback) {
  return getOptionStringValue($option[key], fallback);
}

function getOptionStringValue(value, fallback) {
  if (value === undefined || value === null) {
    return fallback;
  }
  var str = String(value);
  return str.length ? str : fallback;
}

function trim(value) {
  return String(value).replace(/^\s+|\s+$/g, "");
}

function clampInt(value, fallback, min, max) {
  var n = parseInt(value, 10);
  if (isNaN(n)) {
    n = fallback;
  }
  if (n < min) {
    n = min;
  }
  if (n > max) {
    n = max;
  }
  return n;
}

function clampFloat(value, fallback, min, max) {
  var n = parseFloat(value);
  if (isNaN(n)) {
    n = fallback;
  }
  if (n < min) {
    n = min;
  }
  if (n > max) {
    n = max;
  }
  return n;
}

function numberOrZero(value) {
  var n = Number(value);
  if (isNaN(n)) {
    return 0;
  }
  return n;
}

function roundNumber(value, digits) {
  var m = Math.pow(10, digits);
  return Math.round(value * m) / m;
}

function hasModel(data, model) {
  if (!data || !data.data) {
    return false;
  }
  for (var i = 0; i < data.data.length; i++) {
    if (data.data[i] && data.data[i].id === model) {
      return true;
    }
  }
  return false;
}

function getHttpErrorMessage(resp) {
  if (!resp) {
    return "unknown";
  }
  if (resp.error) {
    return resp.error.message || resp.error.localizedDescription || String(resp.error);
  }
  return "unknown";
}

function makeError(type, message, addition) {
  return {
    type: type,
    message: message,
    addition: addition,
    troubleshootingLink: "https://github.com/jundot/omlx"
  };
}
