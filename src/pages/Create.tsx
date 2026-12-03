import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError, api, type AiStatus, type QuestionType } from "../api.ts";
import { Icon, type IconName } from "../components/Icon.tsx";
import { PixelGlow } from "../components/PixelGlow.tsx";

type Source = "upload" | "paste" | "url";

const sources: Array<{ value: Source; label: string; note: string; icon: IconName }> = [
  { value: "upload", label: "Upload", note: "PDF, notes, photos", icon: "upload" },
  { value: "paste", label: "Paste", note: "Any text", icon: "text" },
  { value: "url", label: "Link", note: "Article or YouTube", icon: "link" },
];
const typeOptions: Array<{ value: QuestionType; label: string }> = [
  { value: "mcq", label: "Multiple choice" },
  { value: "true_false", label: "True or false" },
  { value: "fill", label: "Fill in the blank" },
  { value: "short", label: "Short answer" },
];
const counts = [5, 10, 20, 30];
const ACCEPT = ".pdf,.txt,.md,application/pdf,text/plain,text/markdown,image/jpeg,image/png,image/webp,image/gif";

/** Shrinks a photo on this device to at most 1600px on its long side, so uploads stay quick on Wi-Fi. */
async function shrinkPhoto(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 1_500_000) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

function sizeText(bytes: number) {
  return bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export function Create() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [source, setSource] = useState<Source>("upload");
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [count, setCount] = useState(10);
  const [types, setTypes] = useState<QuestionType[]>(["mcq", "true_false", "fill", "short"]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [making, setMaking] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    api<AiStatus>("GET", "/api/ai").then(setStatus).catch(() => setStatus(null));
  }, []);

  const blocked = status && !status.generate.ok ? status.generate : null;
  const hasMaterial = source === "upload" ? files.length > 0 : source === "paste" ? text.trim() !== "" : url.trim() !== "";
  const tooLong = source === "paste" && status !== null && text.length > status.maxInputChars;

  function addFiles(list: FileList | null) {
    if (!list) return;
    // Copy now: the FileList empties when the input is reset, before React runs the updater.
    const added = Array.from(list);
    const valid = added.filter((file) => file.size <= 10 * 1024 * 1024);
    const combined = [...files, ...valid];
    setFiles(combined.slice(0, 5));
    setError(valid.length !== added.length ? "Files must be 10 MB or smaller." :
      combined.length > 5 ? "You can upload at most 5 files at once." : null);
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!hasMaterial || tooLong || types.length === 0) return;
    setError(null);
    const form = new FormData();
    let label = "Pasted text";
    if (source === "upload") {
      for (const f of await Promise.all(files.map(shrinkPhoto))) form.append("files", f);
      label = files.length > 1 ? `${files[0]!.name} + ${files.length - 1} more` : files[0]!.name;
    } else if (source === "paste") {
      form.append("text", text);
    } else {
      form.append("url", url.trim());
      label = url.trim();
    }
    if (title.trim()) form.append("title", title.trim());
    form.append("count", String(count));
    form.append("types", types.join(","));
    setMaking(label);
    const call = new AbortController();
    inFlight.current = call;
    try {
      const { id } = await api<{ id: number }>("POST", "/api/decks/generate", form, call.signal);
      navigate(`/decks/${id}`, { replace: true });
    } catch (err) {
      setMaking(null);
      if (!call.signal.aborted) setError(err instanceof ApiError ? err.message : "Something went wrong making your deck. Try again.");
    }
  }

  // Leaving mid-way stops the AI on the server too, so no deck turns up later.
  useEffect(() => () => inFlight.current?.abort(), []);

  if (making) {
    return (
      <main className="results making" aria-busy="true">
        <PixelGlow className="results-glow" fade />
        <div className="results-inner">
          <p className="results-kicker making-source">{making}</p>
          <h1 className="display results-title">Writing your questions</h1>
          <span className="making-dots" aria-hidden="true"><span /><span /><span /></span>
          <p className="caught-up-note">Long material can take a minute or two. Keep this page open.</p>
          <button className="btn btn-quiet" onClick={() => inFlight.current?.abort()}>Cancel</button>
        </div>
      </main>
    );
  }

  return (
    <main className="page page-narrow create-page">
      <div>
        <h1 className="page-title">New deck</h1>
        <p className="muted create-lede">Give Omzig your notes and it writes the questions.</p>
      </div>

      {blocked && (
        <div className={`ai-notice ai-notice-${blocked.code === "ai_limit" ? "wait" : "off"}`} role="status">
          <span className="empty-emoji" aria-hidden="true">{blocked.code === "ai_not_configured" ? "🔌" : blocked.code === "ai_limit" ? "⏳" : "🔒"}</span>
          <div>
            <p className="ai-notice-title">
              {blocked.code === "ai_not_configured" ? "AI is off" : blocked.code === "ai_limit" ? "That's today's decks" : "AI isn't available here"}
            </p>
            <p className="ai-notice-text">
              {blocked.code === "ai_not_configured" ? "Add your AI key to the .env file (AI_API_KEY), then restart Omzig." : blocked.message}
            </p>
          </div>
        </div>
      )}

      <form className="create-form" onSubmit={submit}>
        <div className="segmented" role="radiogroup" aria-label="Where your material comes from">
          {sources.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={source === s.value}
              className="segment"
              onClick={() => {
                setSource(s.value);
                setError(null);
              }}
            >
              <Icon name={s.icon} size={18} />
              <span className="segment-label">{s.label}</span>
              <span className="segment-note">{s.note}</span>
            </button>
          ))}
        </div>

        {source === "upload" && (
          <div className="upload-area">
            <label
              className={`dropzone${dragging ? " dragging" : ""}${files.length ? " compact" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={drop}
            >
              <input
                ref={fileInput}
                type="file"
                multiple
                accept={ACCEPT}
                className="sr-only"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <span className="dropzone-emoji" aria-hidden="true">📚</span>
              <span className="dropzone-title">{files.length ? "Add more files" : "Choose files or drop them here"}</span>
              <span className="dropzone-note">PDFs, notes or photos · up to 5 files, 10 MB each</span>
            </label>
            {files.length > 0 && (
              <ul className="file-list">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="file-row">
                    <span className="file-emoji" aria-hidden="true">{f.type.startsWith("image/") ? "🖼️" : "📄"}</span>
                    <span className="file-name">{f.name}</span>
                    <span className="file-size">{sizeText(f.size)}</span>
                    <button type="button" className="file-remove" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>
                      <Icon name="close" size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {source === "paste" && (
          <label className="field">
            <span>Your notes</span>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={9} placeholder="Paste a chapter, your lecture notes, anything you want to learn." />
            {tooLong && status && (
              <span className="form-error" role="alert">
                That's {text.length.toLocaleString("en")} characters, over the {status.maxInputChars.toLocaleString("en")} limit. Split it into chapters.
              </span>
            )}
          </label>
        )}

        {source === "url" && (
          <label className="field">
            <span>Web address</span>
            <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://en.wikipedia.org/wiki/Photosynthesis" autoComplete="off" />
            <span className="muted field-hint">A YouTube link works too, if the video has captions.</span>
          </label>
        )}

        <details className="create-options">
          <summary>
            <span className="create-options-title">Options</span>
            <span className="create-options-sum">
              {title.trim() ? `"${title.trim()}", ` : ""}about {count} questions, {types.length === 4 ? "all types" : `${types.length} of 4 types`}
            </span>
          </summary>
          <div className="create-options-body">
          <label className="field">
            <span>Deck name <span className="optional">(optional)</span></span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Omzig picks one if you leave this empty" />
          </label>

          <div className="share-picks" role="radiogroup" aria-label="How many questions">
            <span className="picks-label">How many questions</span>
            {counts.map((n) => (
              <label key={n} className="share-pick">
                <input type="radio" name="count" checked={count === n} onChange={() => setCount(n)} />
                About {n}
              </label>
            ))}
          </div>

          <div className="share-picks" role="group" aria-label="Question types">
            <span className="picks-label">Question types</span>
            {typeOptions.map((t) => (
              <label key={t.value} className="share-pick">
                <input
                  type="checkbox"
                  checked={types.includes(t.value)}
                  onChange={(e) => setTypes(e.target.checked ? [...types, t.value] : types.filter((x) => x !== t.value))}
                />
                {t.label}
              </label>
            ))}
          </div>
          </div>
        </details>
        {types.length === 0 && <p className="form-error" role="alert">Open Options and pick at least one question type.</p>}

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="btn btn-primary btn-lg create-submit" disabled={!!blocked || !hasMaterial || tooLong || types.length === 0}>
          Make my deck
        </button>
        {blocked && <p className="muted create-why">{blocked.code === "ai_not_configured" ? "Turn AI on to make decks." : blocked.message}</p>}
      </form>
    </main>
  );
}
