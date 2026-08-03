import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/admin/page-header";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Input } from "@/components/ui/input";
import { Search, MessageSquare, User as UserIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/_admin/admin/chats")({
  head: () => ({ meta: [{ title: "Chats — Memodrop admin" }] }),
  component: ChatsPage,
});

type MessageRow = {
  id: string;
  user_id: string | null;
  direction: "inbound" | "outbound";
  recipient_number: string | null;
  content_preview: string | null;
  message_type: string;
  sent_at: string;
};

type Profile = { id: string; name: string | null; email: string | null; whatsapp_number: string | null };

type Conversation = {
  key: string; // user_id || number
  userId: string | null;
  number: string;
  name: string;
  email: string | null;
  lastMessage: string;
  lastAt: string;
  lastDirection: "inbound" | "outbound";
};

function formatTime(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const diff = (now.getTime() - d.getTime()) / 86400000;
  if (diff < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString();
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase() || "?";
}

function ChatsPage() {
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [profiles, setProfiles] = useState<Record<string, Profile>>({});
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    (async () => {
      const { data: msgs } = await supabase
        .from("messages_log")
        .select("id,user_id,direction,recipient_number,content_preview,message_type,sent_at")
        .order("sent_at", { ascending: false })
        .limit(5000);
      const list = (msgs as MessageRow[]) ?? [];
      setMessages(list);

      const userIds = Array.from(new Set(list.map((m) => m.user_id).filter(Boolean))) as string[];
      if (userIds.length) {
        const { data: profs } = await supabase
          .from("profiles")
          .select("id,name,email,whatsapp_number")
          .in("id", userIds);
        const map: Record<string, Profile> = {};
        (profs as Profile[] | null)?.forEach((p) => (map[p.id] = p));
        setProfiles(map);
      }
      setLoading(false);
    })();
  }, []);

  const conversations = useMemo<Conversation[]>(() => {
    const map = new Map<string, Conversation>();
    for (const m of messages) {
      const number = (m.recipient_number ?? "").trim();
      const profile = m.user_id ? profiles[m.user_id] : undefined;
      const key = m.user_id ?? number ?? m.id;
      if (!key) continue;
      const existing = map.get(key);
      // messages are sorted DESC, so the first hit is the latest
      if (!existing) {
        map.set(key, {
          key,
          userId: m.user_id,
          number: number || profile?.whatsapp_number || "—",
          name: profile?.name?.trim() || profile?.email || number || "Unknown",
          email: profile?.email ?? null,
          lastMessage: m.content_preview ?? `[${m.message_type}]`,
          lastAt: m.sent_at,
          lastDirection: m.direction,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => +new Date(b.lastAt) - +new Date(a.lastAt));
  }, [messages, profiles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.number.toLowerCase().includes(q) ||
        (c.email ?? "").toLowerCase().includes(q),
    );
  }, [conversations, search]);

  const selected = useMemo(
    () => conversations.find((c) => c.key === selectedKey) ?? null,
    [conversations, selectedKey],
  );

  const thread = useMemo(() => {
    if (!selected) return [];
    return messages
      .filter((m) => (selected.userId ? m.user_id === selected.userId : m.recipient_number === selected.number))
      .slice()
      .sort((a, b) => +new Date(a.sent_at) - +new Date(b.sent_at));
  }, [messages, selected]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [thread.length, selectedKey]);

  return (
    <>
      <PageHeader title="Chats" description="WhatsApp conversations across all customers." />
      <div className="grid h-[calc(100vh-12rem)] grid-cols-1 overflow-hidden rounded-xl border border-border bg-card shadow-elegant md:grid-cols-[340px_1fr]">
        {/* LEFT: customer list */}
        <aside className="flex min-h-0 flex-col border-r border-border bg-muted/30">
          <div className="border-b border-border p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search name or number"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-8"
              />
            </div>
          </div>
          <ScrollArea className="flex-1">
            {loading ? (
              <div className="p-4 text-sm text-muted-foreground">Loading conversations…</div>
            ) : filtered.length === 0 ? (
              <div className="p-4 text-sm text-muted-foreground">No conversations.</div>
            ) : (
              <ul className="divide-y divide-border">
                {filtered.map((c) => (
                  <li key={c.key}>
                    <button
                      onClick={() => setSelectedKey(c.key)}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-accent/60",
                        selectedKey === c.key && "bg-accent",
                      )}
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
                        {initials(c.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate font-medium">{c.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{formatTime(c.lastAt)}</span>
                        </div>
                        <div className="truncate text-xs text-muted-foreground">{c.number}</div>
                        <div className="truncate text-xs text-muted-foreground/90">
                          {c.lastDirection === "outbound" ? "You: " : ""}
                          {c.lastMessage}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </ScrollArea>
        </aside>

        {/* RIGHT: thread */}
        <section className="flex min-h-0 flex-col bg-[oklch(0.96_0.01_140)] dark:bg-[oklch(0.18_0.01_140)]">
          {selected ? (
            <>
              <header className="flex items-center gap-3 border-b border-border bg-background/80 px-4 py-3 backdrop-blur">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/15 text-sm font-medium text-primary">
                  {initials(selected.name)}
                </div>
                <div className="min-w-0">
                  <div className="truncate font-medium">{selected.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {selected.number}
                    {selected.email ? ` · ${selected.email}` : ""}
                  </div>
                </div>
              </header>
              <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
                <div className="mx-auto flex max-w-3xl flex-col gap-2">
                  {thread.map((m, i) => {
                    const prev = thread[i - 1];
                    const showDate =
                      !prev || new Date(prev.sent_at).toDateString() !== new Date(m.sent_at).toDateString();
                    return (
                      <div key={m.id} className="flex flex-col gap-2">
                        {showDate && (
                          <div className="my-2 flex justify-center">
                            <span className="rounded-md bg-background/80 px-2 py-1 text-[11px] text-muted-foreground shadow-sm">
                              {new Date(m.sent_at).toLocaleDateString()}
                            </span>
                          </div>
                        )}
                        <div
                          className={cn(
                            "flex",
                            m.direction === "outbound" ? "justify-end" : "justify-start",
                          )}
                        >
                          <div
                            className={cn(
                              "max-w-[78%] rounded-2xl px-3 py-2 text-sm shadow-sm",
                              m.direction === "outbound"
                                ? "rounded-br-sm bg-[oklch(0.88_0.08_150)] text-foreground dark:bg-[oklch(0.36_0.08_150)]"
                                : "rounded-bl-sm bg-background text-foreground",
                            )}
                          >
                            <pre className="whitespace-pre-wrap break-words font-sans">
                              {m.content_preview ?? `[${m.message_type}]`}
                            </pre>
                            <div className="mt-1 text-right text-[10px] text-muted-foreground">
                              {new Date(m.sent_at).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {thread.length === 0 && (
                    <div className="py-12 text-center text-sm text-muted-foreground">No messages.</div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-muted-foreground">
              <MessageSquare className="h-10 w-10 opacity-50" />
              <div className="text-sm">Select a conversation to view chats</div>
              <div className="flex items-center gap-1 text-xs">
                <UserIcon className="h-3 w-3" /> Read-only view of customer WhatsApp activity
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
