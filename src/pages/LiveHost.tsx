import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api.ts";
import { Avatar } from "../components/Avatar.tsx";
import { Icon } from "../components/Icon.tsx";
import { PixelGlow } from "../components/PixelGlow.tsx";
import { useLive, useSecondsLeft, type HostView, type Send } from "../live.ts";
import { LiveBoard, LiveTiles, Medal } from "./LiveParts.tsx";
import { HostTlsStatus } from "../components/HostTlsStatus.tsx";
import { joinOrigin, type LanStatus } from "../../shared/tls-status.ts";

/** One request supplies the actual join URL and its certificate status. */
function useJoinUrl(code: string) {
  const [data, setData] = useState<LanStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const call = new AbortController();
    setUnavailable(false);
    setData(null);
    api<LanStatus>("GET", "/api/lan", undefined, call.signal)
      .then((result) => { if (!call.signal.aborted) setData(result); })
      .catch(() => { if (!call.signal.aborted) setUnavailable(true); });
    return () => call.abort();
  }, [attempt]);
  const resolved = data ? joinOrigin(location.origin, data.addresses, data.publicOrigin) : null;
  const origin = resolved?.origin ?? (unavailable ? location.origin : null);
  return {
    url: origin ? `${origin}/live/${code}` : null,
    noWifi: resolved?.noWifi ?? false,
    status: data?.tls,
    configuredOrigin: data?.publicOrigin,
    unavailable,
    refresh: () => setAttempt((n) => n + 1),
  };
}

export function LiveHost() {
  const { code = "" } = useParams();
  const live = useLive((send) => send({ t: "host", code }));
  const state = live.state?.role === "host" ? live.state : null;

  if (!state) {
    if (live.error) {
      return (
        <main className="page page-narrow state-page">
          <h1 className="page-title">Can't open this game</h1>
          <p className="form-error" role="alert">{live.error.message}</p>
          <Link className="btn btn-primary" to="/live">Back to Play live</Link>
        </main>
      );
    }
    return <main className="page-loading" aria-busy="true" aria-label="Opening the game" />;
  }

  const { view } = state;
  return (
    <div className={`live live-host phase-${view.phase}`}>
      <HostBar title={state.deckTitle} mode={state.mode} view={view} send={live.send} connection={live.connection} />
      {live.error && <p className="live-toast form-error" role="alert">{live.error.message}</p>}
      {view.phase === "lobby" && <Lobby code={code} view={view} send={live.send} />}
      {(view.phase === "question" || view.phase === "reveal") && <HostRound view={view} receivedAt={state.receivedAt} send={live.send} />}
      {view.phase === "podium" && <HostPodium title={state.deckTitle} view={view} />}
    </div>
  );
}

function HostBar({ title, mode, view, send, connection }: { title: string; mode: string; view: HostView; send: Send; connection: string }) {
  const [confirming, setConfirming] = useState(false);
  const navigate = useNavigate();
  return (
    <header className="live-bar">
      <span className="live-bar-title">
        <span className="wordmark live-wordmark">Omzig</span> {title}
        <span className="live-bar-meta">
          {mode === "race" ? "Race" : `Survival, ${view.lives} ${view.lives === 1 ? "life" : "lives"}`} · {view.seconds}s
        </span>
      </span>
      <span className={location.protocol === "https:" ? "live-pill host-tls-ok" : "live-pill live-pill-warn"} title="This host browser's transport">{location.protocol === "https:" ? "HTTPS" : "HTTP"}</span>
      {connection === "lost" && <span className="live-pill live-pill-warn" role="status">Reconnecting…</span>}
      {view.phase === "podium" ? null : confirming ? (
        <span className="live-bar-actions">
          <button className="btn btn-danger btn-sm" onClick={() => (send({ t: "end" }), setConfirming(false))}>End for everyone</button>
          <button className="btn btn-quiet btn-sm" onClick={() => setConfirming(false)}>Keep playing</button>
        </span>
      ) : view.phase === "lobby" ? (
        <button className="btn btn-quiet btn-sm" onClick={() => navigate("/live")}>Cancel game</button>
      ) : (
        <button className="btn btn-quiet btn-sm" onClick={() => setConfirming(true)}>End game</button>
      )}
    </header>
  );
}

function Lobby({ code, view, send }: { code: string; view: HostView; send: Send }) {
  const { url, noWifi, status, configuredOrigin, unavailable, refresh } = useJoinUrl(code);
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setQr(null);
    if (url) void QRCode.toDataURL(url, { margin: 1, width: 280, color: { dark: "#111827", light: "#ffffff" } })
      .then((value) => { if (current) setQr(value); })
      .catch(() => { /* The written join URL remains available. */ });
    return () => { current = false; };
  }, [url]);
  const players = view.players.filter((p) => p.connected);

  return (
    <main className="live-lobby">
      <section className="live-join-card hero">
        <PixelGlow className="hero-glow" />
        <div className="live-join-inner">
          <div className="live-join-text">
            <p className="live-join-label">Join on your phone at</p>
            <p className="live-join-url">{url ?? "…"}</p>
            <p className="live-join-label">with game code</p>
            <p className="live-code" aria-label={`Game code ${code.split("").join(" ")}`}>{code}</p>
            {noWifi && <p className="live-note">This computer isn't on Wi-Fi, so only it can join. Connect to Wi-Fi and reload.</p>}
          </div>
          {qr ? <img className="live-qr" src={qr} alt="QR code that opens the game" width={280} height={280} /> : <span className="live-qr" aria-hidden="true" />}
        </div>
      </section>

      <HostTlsStatus hostOrigin={location.origin} join={url} status={status} configuredOrigin={configuredOrigin} unavailable={unavailable} refresh={refresh} />

      <section className="live-players" aria-labelledby="players-title">
        <div className="live-players-head">
          <h2 id="players-title" className="section-title">
            {players.length === 0 ? "Waiting for players" : `${players.length} ${players.length === 1 ? "player" : "players"}`}
          </h2>
          <button className="btn btn-primary btn-lg" disabled={players.length === 0} onClick={() => send({ t: "start" })}>
            <Icon name="play" size={18} /> Start game
          </button>
        </div>
        {players.length === 0 ? (
          <p className="muted">Names show up here as people join.</p>
        ) : (
          <ul className="live-chips" aria-live="polite">
            {players.map((p) => (
              <li key={p.id} className="live-chip">
                <Avatar name={p.nickname} /> {p.nickname}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

function HostRound({ view, receivedAt, send }: { view: HostView; receivedAt: number; send: Send }) {
  const left = useSecondsLeft(view.endsIn, receivedAt, view.paused);
  const q = view.question!;
  const reveal = view.phase === "reveal" ? view.reveal : undefined;

  return (
    <main className="live-round">
      <div className="live-round-meta">
        <span>Question {view.questionNumber} of {view.questionCount}</span>
        {view.phase === "question" && (
          <span className="live-answered" aria-live="polite">
            {view.answered} of {view.answering} answered
          </span>
        )}
      </div>

      <div className="live-round-main">
        <div className="live-question">
          <h1 className="live-prompt">{q.prompt}</h1>
          {q.type === "fill" ? (
            <div className={reveal ? "live-fill is-revealed" : "live-fill"}>
              {reveal ? (
                <>
                  <span className="live-fill-label">Answer</span>
                  <span className="live-fill-answer">{reveal.answer}</span>
                </>
              ) : (
                <span className="muted">Type your answer on your phone.</span>
              )}
            </div>
          ) : (
            <LiveTiles choices={q.choices} trueFalse={q.type === "true_false"} answer={reveal?.answer} counts={reveal?.counts} />
          )}
        </div>

        {reveal && (
          <aside className="live-side" aria-label="Standings">
            <p className="live-right">
              <strong>{reveal.right}</strong> of {view.answering + reveal.knockedOut.length} got it right
            </p>
            {reveal.spared && <p className="live-note">Everyone left would have been knocked out, so nobody is.</p>}
            {reveal.knockedOut.length > 0 && (
              <p className="live-note live-note-out">
                <span aria-hidden="true">💔</span> Out: {reveal.knockedOut.join(", ")}
              </p>
            )}
            <LiveBoard rows={view.leaderboard.slice(0, 5)} />
          </aside>
        )}
      </div>

      <footer className="live-controls">
        <span className={`live-timer${left !== null && left <= 5 && view.phase === "question" ? " is-low" : ""}`} role="timer" aria-label={view.paused ? "Paused" : `${left} seconds left`}>
          {view.paused ? "Paused" : view.phase === "question" ? left : `Next in ${left}`}
        </span>
        <span className="live-controls-actions">
          <button className="btn btn-quiet" onClick={() => send({ t: view.paused ? "resume" : "pause" })}>{view.paused ? "Resume" : "Pause"}</button>
          <button className="btn btn-primary" onClick={() => send({ t: "skip" })}>
            {view.phase === "question" ? "Show answer" : view.questionNumber === view.questionCount ? "See the podium" : "Next question"}
          </button>
        </span>
      </footer>
    </main>
  );
}

function HostPodium({ title, view }: { title: string; view: HostView }) {
  const [first, second, third] = view.leaderboard;
  const rest = view.leaderboard.slice(3);
  return (
    <main className="results live-podium">
      <PixelGlow className="results-glow" fade />
      <div className="results-inner live-podium-inner">
        <p className="results-kicker">{title}</p>
        <h1 className="display results-title">{first ? `${first.nickname} wins!` : "Game over"}</h1>
        <ol className="podium" aria-label="Top three">
          {[second, first, third].map((p, i) =>
            p ? (
              <li key={p.id} className={`podium-step podium-${p.rank}`} style={{ order: i }}>
                <Medal rank={p.rank} />
                <span className="podium-name">{p.nickname}</span>
                <span className="podium-score">{p.score.toLocaleString("en")}</span>
              </li>
            ) : null,
          )}
        </ol>
        {rest.length > 0 && <LiveBoard rows={rest} />}
        <div className="results-actions">
          <Link className="btn btn-primary btn-lg" to="/live">Host another game</Link>
          <Link className="btn btn-quiet btn-lg" to="/">Done</Link>
        </div>
      </div>
    </main>
  );
}
