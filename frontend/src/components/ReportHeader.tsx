import { useState } from "react";
import type { PageSummary } from "../../../shared/protocol";
import { hostOf } from "../report";
import { ScoreRing } from "./ScoreRing";

interface Props {
  url: string;
  page: PageSummary | null;
  verdict: string;
  canExport: boolean;
  onCopy: () => Promise<void>;
  onDownload: () => void;
}

/** Site identity, overall score, verdict and export actions. */
export function ReportHeader({ url, page, verdict, canExport, onCopy, onDownload }: Props) {
  const [copied, setCopied] = useState(false);
  const [faviconOk, setFaviconOk] = useState(true);

  const copy = async () => {
    await onCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <header className="report-header panel">
      <div className="site">
        {page?.favicon && faviconOk ? (
          <img className="favicon" src={page.favicon} alt="" referrerPolicy="no-referrer" onError={() => setFaviconOk(false)} />
        ) : (
          <span className="favicon placeholder">{hostOf(url).charAt(0).toUpperCase()}</span>
        )}
        <div className="site-text">
          <h1>{page?.title || hostOf(url)}</h1>
          <a href={page?.url ?? url} target="_blank" rel="noreferrer">
            {hostOf(page?.url ?? url)}
          </a>
        </div>
        {page && <ScoreRing score={page.scores.overall} size={60} label="Overall health" />}
      </div>

      {verdict ? <p className="verdict">{verdict}</p> : page?.description ? <p className="site-desc">{page.description}</p> : null}

      <div className="report-actions">
        <button type="button" className="secondary small" onClick={copy} disabled={!page}>
          {copied ? "Copied ✓" : "Copy report"}
        </button>
        <button type="button" className="secondary small" onClick={onDownload} disabled={!canExport}>
          Download audio
        </button>
      </div>
    </header>
  );
}
