/**
 * "Play sample" in voice settings: a few seconds of a voice in one language.
 *
 * With a Sarvam key the sample comes from Sarvam's text-to-speech REST API (Bulbul); without
 * one it is a short placeholder tone, so the screen still works in development and tests.
 * Re-check the request shape against docs/setup/sarvam.md before going live.
 */

import {
  isKoyalVoice,
  KOYAL_TTS_MODEL,
  KOYAL_VOICES,
  koyalLanguage,
  ttsModelForVoice,
} from "@eigen/shared";

const SARVAM_TTS_URL = "https://api.sarvam.ai/text-to-speech";
const PLIVO_API_URL = "https://api.plivo.com";

export const SARVAM_LANGUAGE: Record<string, string> = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
  gu: "gu-IN",
  ta: "ta-IN",
  te: "te-IN",
  kn: "kn-IN",
  bn: "bn-IN",
  ml: "ml-IN",
  pa: "pa-IN",
  or: "od-IN",
};

export { SARVAM_VOICES } from "@eigen/shared";

/** A 16 kHz mono WAV of a soft tone whose length follows the text (the FAKE voice). */
export function toneWav(text: string): Buffer {
  const rate = 16000;
  const samples = Math.floor(Math.min(0.3 + 0.055 * text.length, 6) * rate);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    data.writeInt16LE(Math.round(1200 * Math.sin((2 * Math.PI * 220 * i) / rate)), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** A WAV header around raw 16-bit mono PCM. */
export function pcmToWav(pcm: Buffer, rate: number): Buffer {
  const header = toneWav("").subarray(0, 44);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export async function speechSample(input: {
  text: string;
  locale: string;
  voice: string;
  sarvamApiKey: string;
  /** Plivo keys for Koyal voices (ADR 0069). */
  plivo?: { authId: string; authToken: string };
  fetchImpl?: typeof fetch;
}): Promise<{ wav: Buffer; provider: "sarvam" | "koyal" | "fake" }> {
  if (isKoyalVoice(input.voice)) {
    const plivo = input.plivo;
    if (!plivo?.authId || !plivo.authToken) return { wav: toneWav(input.text), provider: "fake" };
    const rate = 24000;
    const language = koyalLanguage(input.voice, input.locale);
    const res = await (input.fetchImpl ?? fetch)(
      `${PLIVO_API_URL}/v1/Account/${encodeURIComponent(plivo.authId)}/TTS/`,
      {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${plivo.authId}:${plivo.authToken}`).toString("base64")}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          text: input.text.slice(0, 500),
          model_id: KOYAL_TTS_MODEL,
          voice_id: KOYAL_VOICES[input.voice]!.id,
          ...(language ? { language } : {}),
          output_format: { container: "raw", encoding: "pcm_s16le", sample_rate: rate },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) throw new Error(`speech sample failed (${res.status})`);
    return { wav: pcmToWav(Buffer.from(await res.arrayBuffer()), rate), provider: "koyal" };
  }
  if (!input.sarvamApiKey) return { wav: toneWav(input.text), provider: "fake" };
  const res = await (input.fetchImpl ?? fetch)(SARVAM_TTS_URL, {
    method: "POST",
    headers: { "api-subscription-key": input.sarvamApiKey, "content-type": "application/json" },
    body: JSON.stringify({
      text: input.text.slice(0, 500),
      target_language_code: SARVAM_LANGUAGE[input.locale] ?? "en-IN",
      speaker: input.voice,
      // The voice name decides the model (ADR 0066); v4 voices only exist on bulbul:v4-flash.
      model: ttsModelForVoice(input.voice),
      speech_sample_rate: 22050,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`speech sample failed (${res.status})`);
  const body = (await res.json()) as { audios?: string[] };
  const audio = body.audios?.[0];
  if (!audio) throw new Error("speech sample: no audio returned");
  return { wav: Buffer.from(audio, "base64"), provider: "sarvam" };
}
