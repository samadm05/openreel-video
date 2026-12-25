import { useEffect } from "react";
import type { MediaItem } from "@openreel/core";
import { getSourceTranscriptStore, useSourceTranscripts } from "../../../stores/source-transcript-store";
import { getMediaIntelligenceStore, useMediaIntelligence } from "../../../stores/media-intelligence-store";

/** Load what is already known about these clips from the caches. Never starts an analysis or a transcription. */
export function useKnownFootage(items: readonly MediaItem[]) {
  const key = items.map((item) => item.id).join(" ");
  useEffect(() => {
    for (const item of items) {
      void getMediaIntelligenceStore().getState().refresh(item).catch(() => undefined);
      if (item.type !== "image") void getSourceTranscriptStore().getState().refresh(item).catch(() => undefined);
    }
    // The list is rebuilt on every edit; only a different set of clips needs another look.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const analyses = useMediaIntelligence((state) => state.entries);
  const transcripts = useSourceTranscripts((state) => state.entries);
  return { analyses, transcripts, untranscribed: items.filter((item) => item.type !== "image" && transcripts[item.id]?.status !== "ready" && !transcripts[item.id]?.noSpeech) };
}
