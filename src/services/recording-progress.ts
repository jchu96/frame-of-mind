const descriptions = {
  fingerprint: "Reading the recording to fingerprint it",
  packets: "Reading picture packet times",
  decode: "Decoding every picture frame to measure its timing",
};

export async function withRecordingProgress<T>(tell: (line: string) => void, step: keyof typeof descriptions,
  bytes: number | bigint, work: () => Promise<T>) {
  const line = `${descriptions[step]}: ${bytes} bytes.`;
  tell(line);
  const timer = setInterval(() => tell(line), 30_000);
  timer.unref();
  try { return await work(); }
  finally { clearInterval(timer); }
}
