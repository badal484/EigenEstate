import { describe, expect, it } from "vitest";
import { speechSample } from "../src/voice/sample.ts";

describe("Play sample", () => {
  it("asks Plivo Koyal for a Koyal voice and wraps the audio as WAV", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(new Uint8Array(4800), { status: 200 });
    }) as unknown as typeof fetch;
    const sample = await speechSample({
      text: "Hi, this is Asha.",
      locale: "en",
      voice: "koyal_ritika_hi",
      sarvamApiKey: "",
      plivo: { authId: "MA_TEST", authToken: "test-token" },
      fetchImpl,
    });
    expect(sample.provider).toBe("koyal");
    expect(sample.wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(sample.wav.readUInt32LE(24)).toBe(24000);
    expect(sample.wav.length).toBe(44 + 4800);
    expect(calls[0]!.url).toBe("https://api.plivo.com/v1/Account/MA_TEST/TTS/");
    const body = JSON.parse(String(calls[0]!.init.body)) as Record<string, unknown>;
    expect(body.voice_id).toBe("Hiqcy02wuf8a4sCMcdNO");
    // English with a Hindi voice: no language, Koyal detects it.
    expect(body.language).toBeUndefined();
  });

  it("plays a placeholder tone for a Koyal voice without Plivo keys", async () => {
    const sample = await speechSample({
      text: "Hi",
      locale: "hi",
      voice: "koyal_ritika_hi",
      sarvamApiKey: "sarvam-test-key",
    });
    expect(sample.provider).toBe("fake");
  });
});
