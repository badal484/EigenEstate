import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { API_PREFIX, LOCALE_CODES } from "@eigen/shared";
import { Button, Card, Checkbox, PageHeader, Select, Spinner } from "../../components/ui/index.ts";
import { api } from "../../lib/api.ts";

interface LabSamples {
  locale: string;
  sentences: Array<{ key: string; text: string }>;
  candidates: Array<{ blindToken: string; label: string }>;
}

interface LabResult {
  locale: string;
  voiceId: string;
  ratings: number;
  meanScore: number;
  favorites: number;
}

export function VoiceLabPage() {
  const qc = useQueryClient();
  const [locale, setLocale] = useState<string>("hi");
  const [sentenceKey, setSentenceKey] = useState("s1");
  const [scores, setScores] = useState<
    Record<string, { naturalness: number; clarity: number; warmth: number; trust: number; fav: boolean }>
  >({});

  const samples = useQuery({
    queryKey: ["platform", "voice-lab", "samples", locale],
    queryFn: () => api.get<LabSamples>(`/platform/voice-lab/samples?locale=${locale}`),
  });

  const results = useQuery({
    queryKey: ["platform", "voice-lab", "results", locale],
    queryFn: () =>
      api.get<{ results: LabResult[] }>(`/platform/voice-lab/results?locale=${locale}`),
  });

  const submit = useMutation({
    mutationFn: (body: {
      locale: string;
      blindToken: string;
      sampleKey: string;
      naturalness: number;
      clarity: number;
      warmth: number;
      trust: number;
      isFavorite: boolean;
    }) => api.post("/platform/voice-lab/ratings", body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["platform", "voice-lab", "results"] }),
  });

  const playCandidate = (blindToken: string) => {
    const url = `${API_PREFIX}/platform/voice-lab/sample-audio?locale=${encodeURIComponent(locale)}&blindToken=${encodeURIComponent(blindToken)}&sentenceKey=${encodeURIComponent(sentenceKey)}`;
    const audio = new Audio(url);
    void audio.play();
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Voice Listening Lab (Blind Test)"
        intro="Listen to blinded voice candidates and score naturalness, clarity, warmth, and trust (1-5)."
      />
      <Card>
        <div className="flex flex-wrap gap-4">
          <Select
            label="Language"
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
            options={LOCALE_CODES.map((l) => ({ value: l, label: l }))}
          />
          {samples.data && (
            <Select
              label="Sentence"
              value={sentenceKey}
              onChange={(e) => setSentenceKey(e.target.value)}
              options={samples.data.sentences.map((s) => ({
                value: s.key,
                label: `${s.key}: ${s.text.slice(0, 60)}`,
              }))}
            />
          )}
        </div>
      </Card>

      {samples.isPending ? (
        <Spinner />
      ) : (
        samples.data?.candidates.map((c) => {
          const cur = scores[c.blindToken] ?? {
            naturalness: 4,
            clarity: 4,
            warmth: 4,
            trust: 4,
            fav: false,
          };
          const update = (patch: Partial<typeof cur>) =>
            setScores((prev) => ({ ...prev, [c.blindToken]: { ...cur, ...patch } }));
          return (
            <Card key={c.blindToken} title={c.label}>
              <div className="flex flex-wrap items-center gap-4">
                <Button variant="secondary" size="sm" onClick={() => playCandidate(c.blindToken)}>
                  Play blind sample
                </Button>
                {(["naturalness", "clarity", "warmth", "trust"] as const).map((field) => (
                  <Select
                    key={field}
                    label={field}
                    value={String(cur[field])}
                    onChange={(e) => update({ [field]: Number(e.target.value) })}
                    options={["1", "2", "3", "4", "5"].map((n) => ({ value: n, label: n }))}
                  />
                ))}
                <Checkbox
                  label="Favourite"
                  checked={cur.fav}
                  onChange={(e) => update({ fav: e.target.checked })}
                />
                <Button
                  size="sm"
                  loading={submit.isPending}
                  onClick={() =>
                    submit.mutate({
                      locale,
                      blindToken: c.blindToken,
                      sampleKey: sentenceKey,
                      naturalness: cur.naturalness,
                      clarity: cur.clarity,
                      warmth: cur.warmth,
                      trust: cur.trust,
                      isFavorite: cur.fav,
                    })
                  }
                >
                  Save rating
                </Button>
              </div>
            </Card>
          );
        })
      )}

      <Card title="Ranked Winners (Unblinded)">
        {results.data?.results.length ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="py-2 text-left font-medium">Voice</th>
                <th className="py-2 text-right font-medium">Mean (1-5)</th>
                <th className="py-2 text-right font-medium">Favourites</th>
                <th className="py-2 text-right font-medium">Ratings</th>
              </tr>
            </thead>
            <tbody>
              {results.data.results.map((r) => (
                <tr key={`${r.locale}-${r.voiceId}`} className="border-b border-border">
                  <td className="py-2">{r.voiceId}</td>
                  <td className="py-2 text-right tabular-nums">{r.meanScore}</td>
                  <td className="py-2 text-right tabular-nums">{r.favorites}</td>
                  <td className="py-2 text-right tabular-nums">{r.ratings}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-ink-muted">No blind ratings recorded for this language yet.</p>
        )}
      </Card>
    </div>
  );
}
