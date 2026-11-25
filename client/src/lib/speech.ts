export type Recognizer = {
  supported: boolean;
  start: () => void;
  stop: () => void;
};

// Browser speech recognition. The mic = the closer in the room; the far-end
// customer would come from a telephony STT (e.g. Deepgram) in production.
export function createRecognizer(
  onResult: (text: string, isFinal: boolean) => void
): Recognizer {
  const SR: any =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SR) return { supported: false, start() {}, stop() {} };

  const rec = new SR();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = "en-US";

  let stopped = false;
  rec.onresult = (e: any) => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      onResult(r[0].transcript, r.isFinal);
    }
  };
  // Chrome auto-stops after a pause; restart to keep it continuous.
  rec.onend = () => {
    if (!stopped) {
      try {
        rec.start();
      } catch {
        /* already starting */
      }
    }
  };

  return {
    supported: true,
    start() {
      stopped = false;
      try {
        rec.start();
      } catch {
        /* already started */
      }
    },
    stop() {
      stopped = true;
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
    },
  };
}
