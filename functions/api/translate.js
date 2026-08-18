const DICTIONARY_BASE =
  "https://sutian.moe.edu.tw/zh-hant/tshiau/";

const GEMINI_MODEL =
  "gemini-3.6-flash";

function json(data, status = 200) {

  return new Response(
    JSON.stringify(data),
    {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
      }
    }
  );
}

async function getDictionaryReference(text) {

  try {

    const query =
      encodeURIComponent(
        text.slice(0, 80)
      );

    const url =
      `${DICTIONARY_BASE}?lui=tai_su&tsha=${query}`;

    const response =
      await fetch(url, {
        headers: {
          "User-Agent":
            "Taiwan-Minnan-Translator/1.0"
        }
      });

    if (!response.ok) {
      return "";
    }

    const html =
      await response.text();

    const clean =
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/\s+/g, " ")
        .trim();

    const marker =
      "搜尋辭典";

    const index =
      clean.indexOf(marker);

    if (index >= 0) {

      return clean.slice(
        Math.max(0, index - 500),
        index + 7000
      );

    }

    return clean.slice(0, 7000);

  } catch {

    return "";
  }
}

function buildPrompt({
  text,
  from,
  to,
  dictionary
}) {

  const direction =
    from === "nan" && to === "zh"
      ? "台湾闽南语 → 普通话"
      : from === "zh" && to === "nan"
      ? "普通话 → 台湾闽南语"
      : "台湾闽南语 → 普通话";

  return `
你是台湾闽南语（臺灣台語）翻译助手。

翻译方向：
${direction}

请严格遵守：

1. 如果输入是台湾闽南语，要优先按照台湾闽南语的实际口语理解。
2. 优先采用台湾教育部《臺灣台語常用詞辭典》的词目、用字和释义作为参考。
3. 不要因为发音接近，就擅自把闽南语当成普通话。
4. 如果一句话中有词典没有收录的口语，要根据上下文自然理解。
5. 普通话翻译要自然，不要逐字硬翻。
6. 普通话 → 闽南语时，优先使用台湾常用台语表达。
7. 不要编造原文没有的信息。

下面是从教育部《臺灣台語常用詞辭典》查询到的参考资料。
它只是辅助资料，不能机械照抄：

${dictionary || "本次没有取得词典检索结果，请根据台湾闽南语语言知识判断。"}

只输出 JSON：

{
  "transcript": "原话",
  "translation": "翻译结果"
}
`;
}

async function callGemini(env, prompt, audioBase64, mimeType) {

  const parts = [
    {
      text: prompt
    }
  ];

  if (audioBase64) {

    parts.push({
      inlineData: {
        mimeType,
        data: audioBase64
      }
    });

  }

  const response =
    await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.GEMINI_API_KEY
        },

        body: JSON.stringify({
          contents: [
            {
              parts
            }
          ],

          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json"
          }
        })
      }
    );

  const data =
    await response.json();

  if (!response.ok) {

    throw new Error(
      data?.error?.message ||
      "Gemini API 请求失败"
    );

  }

  const output =
    data?.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

  if (!output) {
    throw new Error("没有得到翻译结果");
  }

  try {

    return JSON.parse(output);

  } catch {

    return {
      transcript: "",
      translation: output
    };
  }
}

export async function onRequestPost(context) {

  const request =
    context.request;

  const env =
    context.env;

  if (!env.GEMINI_API_KEY) {

    return json(
      {
        error:
          "还没有设置 GEMINI_API_KEY"
      },
      500
    );
  }

  try {

    const contentType =
      request.headers.get(
        "content-type"
      ) || "";

    let text = "";
    let from = "nan";
    let to = "zh";

    let audioBase64 = null;
    let mimeType = null;


    /* ==========================
       文字翻译
    ========================== */

    if (
      contentType.includes(
        "application/json"
      )
    ) {

      const body =
        await request.json();

      text =
        String(body.text || "").trim();

      from =
        body.from || "nan";

      to =
        body.to || "zh";

      if (!text) {

        return json(
          {
            error: "没有输入文字"
          },
          400
        );
      }

    }


    /* ==========================
       音频翻译
    ========================== */

    else if (
      contentType.includes(
        "multipart/form-data"
      )
    ) {

      const form =
        await request.formData();

      const audio =
        form.get("audio");

      from =
        form.get("from") || "nan";

      to =
        form.get("to") || "zh";

      if (
        !audio ||
        typeof audio.arrayBuffer !== "function"
      ) {

        return json(
          {
            error: "没有收到录音"
          },
          400
        );
      }


      const buffer =
        await audio.arrayBuffer();

      const bytes =
        new Uint8Array(buffer);


      let binary = "";

      const chunk =
        0x8000;

      for (
        let i = 0;
        i < bytes.length;
        i += chunk
      ) {

        binary += String.fromCharCode(
          ...bytes.subarray(
            i,
            Math.min(
              i + chunk,
              bytes.length
            )
          )
        );

      }

      audioBase64 =
        btoa(binary);

      mimeType =
        audio.type ||
        "audio/mp4";

      text =
        "(这是录音，请先识别语音)";
    }


    else {

      return json(
        {
          error: "不支持的请求格式"
        },
        415
      );
    }


    /* ==========================
       查询教育部词典
    ========================== */

    const dictionary =
      await getDictionaryReference(
        text
      );


    /* ==========================
       Gemini
    ========================== */

    const prompt =
      buildPrompt({
        text,
        from,
        to,
        dictionary
      });


    const result =
      await callGemini(
        env,
        prompt,
        audioBase64,
        mimeType
      );


    return json({
      transcript:
        result.transcript || (
          audioBase64
            ? ""
            : text
        ),

      translation:
        result.translation || ""
    });


  } catch (error) {

    console.error(error);

    return json(
      {
        error:
          error?.message ||
          "服务器发生错误"
      },
      500
    );
  }
}
