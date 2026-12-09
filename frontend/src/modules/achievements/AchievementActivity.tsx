import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../api";
import { useApiResource } from "../../components/useApiResource";
import { BadgeDialog, BadgeImage, Dialog, Pager } from "./AchievementUI";
import { PATH, listPath } from "./achievements";
import type { Card, Notification, Page } from "./achievements";

export function ProfileBadges({ userId, revision = 0 }: { userId: number; revision?: number }) {
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<Card>();
  const [cursors, setCursors] = useState<number[]>([]);
  const path = `${PATH}/profiles/${userId}`;
  const badges = useApiResource<Page<Card> & { total: number }>(path, revision, true);
  const nextPage = useApiResource<Page<Card>>(expanded && cursors.length ? listPath(path, "", cursors.at(-1)) : null, revision);
  const page = cursors.length ? nextPage.data : badges.data;
  if (!badges.data?.items.length) return null;

  function badge(card: Card) {
    return <button key={card.id} className="achievement-profile-badge" type="button" title={card.title}
      aria-label={card.title} onClick={() => setDetail(card)}><BadgeImage card={card} /></button>;
  }

  function closeExpanded() {
    setExpanded(false);
    setCursors([]);
  }

  return <>
    <div className="achievement-profile" aria-label="Полученные достижения">
      {badges.data.items.slice(0, 4).map(badge)}
      {badges.data.total > 4 && <button type="button" className="achievement-profile-more"
        aria-label="Показать все достижения" onClick={() => setExpanded(true)}>+{badges.data.total - 4}</button>}
    </div>
    {expanded && <Dialog label="Полученные достижения" onClose={closeExpanded}>
      <header className="achievement-editor-header"><h2>Полученные достижения</h2>
        <button type="button" aria-label="Закрыть" onClick={closeExpanded}>×</button></header>
      <div className="achievement-profile-list">{page?.items.map(badge)}</div>
      {nextPage.loading && <p role="status">Загрузка…</p>}
      {nextPage.error && <p role="alert" className="error">{nextPage.error}</p>}
      <Pager next={page?.next} previous={cursors.length > 0}
        onNext={(id) => setCursors((current) => [...current, id])} onPrevious={() => setCursors((current) => current.slice(0, -1))} />
    </Dialog>}
    {detail && <BadgeDialog card={detail} onClose={() => setDetail(undefined)} />}
  </>;
}

const POLL_INTERVAL = 20_000;

export function AchievementNotifications({ revision, onReceived }: { revision: number; onReceived: (wallet: boolean) => void }) {
  const [notices, setNotices] = useState<Notification[]>([]);
  const [nextRevision, setNextRevision] = useState(0);
  const [closing, setClosing] = useState(false);
  const [failure, setFailure] = useState<string>();
  const seen = useRef(new Set<number>());
  const dismissals = useRef(new Set<number>());
  const notice = notices[0];
  const onReceivedRef = useRef(onReceived);

  useEffect(() => { onReceivedRef.current = onReceived; }, [onReceived]);
  useEffect(() => {
    const request = new AbortController();
    let timer: number | undefined;
    let pending = false;
    async function check() {
      window.clearTimeout(timer);
      if (pending || request.signal.aborted || document.hidden) return;
      pending = true;
      try {
        const latest = (await apiRequest<Notification[]>(`${PATH}/notifications`, { signal: request.signal }))
          .filter(({ id }) => !dismissals.current.has(id));
        if (request.signal.aborted) return;
        const received = latest.filter(({ id }) => !seen.current.has(id));
        if (received.length) {
          for (const { id } of received) seen.current.add(id);
          onReceivedRef.current(received.some(({ wallet_reward }) => wallet_reward));
        }
        setNotices(latest);
      } catch {
        // Повторяем при следующем опросе или возвращении пользователя.
      } finally {
        pending = false;
        if (!request.signal.aborted && !document.hidden) timer = window.setTimeout(check, POLL_INTERVAL);
      }
    }
    void check();
    document.addEventListener("visibilitychange", check);
    return () => {
      request.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [revision, nextRevision]);

  async function acknowledge() {
    if (!notice || closing) return;
    setClosing(true);
    setFailure(undefined);
    try {
      await apiRequest(`${PATH}/notifications/${notice.id}/acknowledge`, { method: "PUT" });
      dismissals.current.add(notice.id);
      if (dismissals.current.size > 30) {
        const oldest = dismissals.current.values().next();
        if (!oldest.done) dismissals.current.delete(oldest.value);
      }
      seen.current.delete(notice.id);
      setNotices((current) => current.filter(({ id }) => id !== notice.id));
      setNextRevision((current) => current + 1);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Не удалось закрыть уведомление. Повторите попытку.");
    } finally {
      setClosing(false);
    }
  }

  if (!notice) return null;
  return <BadgeDialog key={notice.id} card={notice.card} notice={notice} busy={closing} error={failure}
    onClose={() => void acknowledge()} />;
}
