"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

type NarrativeMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

type HistoryResponse = {
  data: {
    messages: NarrativeMessage[];
  };
};

type SendResponse = {
  data: {
    message: string;
  };
};

export function GameMasterChat({ sessionId }: { sessionId: string }) {
  const [messages, setMessages] = useState<NarrativeMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const loadMessages = useCallback(async (showError = false) => {
    try {
      const response = await fetch(
        `/api/game-sessions/${sessionId}/narrate`,
        { cache: "no-store" },
      );

      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : `Ошибка загрузки (${response.status})`,
        );
      }

      const result = body as HistoryResponse;
      setMessages(result.data.messages ?? []);
      if (showError) setError("");
    } catch (e) {
      if (showError) {
        setError(
          e instanceof Error
            ? e.message
            : "Не удалось загрузить историю переписки",
        );
      }
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => {
      void loadMessages(true);
    }, 0);

    const intervalTimer = window.setInterval(() => {
      void loadMessages(false);
    }, 5000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [loadMessages]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const message = draft.trim();

    if (!message || sending || message.length > 2000) return;

    setSending(true);
    setError("");

    try {
      const response = await fetch(
        `/api/game-sessions/${sessionId}/narrate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message }),
        },
      );

      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          typeof body.error === "string"
            ? body.error
            : `Ошибка отправки (${response.status})`,
        );
      }

      const result = body as SendResponse;

      if (!result.data?.message) {
        throw new Error("Игровой мастер вернул пустой ответ");
      }

      setDraft("");
      await loadMessages(true);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Не удалось отправить сообщение",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="rounded-xl border border-[#493923] bg-[#17130f]/95 p-4 shadow-[0_12px_40px_rgba(0,0,0,.35)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-[#e4d3ad]">
            Игровой мастер
          </h3>
          <p className="mt-1 text-xs text-[#96876f]">
            Общая переписка участников игровой сессии
          </p>
        </div>
        <span className="text-xs text-[#8f8068]">
          Ollama · Qwen 3.5
        </span>
      </div>

      <div
        className="mb-3 max-h-[480px] min-h-[180px] space-y-3 overflow-y-auto rounded-lg border border-[#342a1d] bg-[#0e0c0a] p-3"
        aria-live="polite"
      >
        {loading ? (
          <p className="py-8 text-center text-sm text-[#96876f]">
            Загрузка переписки…
          </p>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#96876f]">
            Переписка пока пуста. Опишите мастеру, что делает ваш персонаж.
          </p>
        ) : (
          messages.map((message) => (
            <article
              key={message.id}
              className={`rounded-lg border p-3 ${
                message.role === "assistant"
                  ? "border-[#66502c] bg-[#211a10]"
                  : "border-[#34475a] bg-[#111923]"
              }`}
            >
              <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`text-xs font-semibold ${
                    message.role === "assistant"
                      ? "text-[#e4c47c]"
                      : "text-sky-200"
                  }`}
                >
                  {message.role === "assistant" ? "Игровой мастер" : "Игрок"}
                </span>
                <time className="text-[10px] text-[#897b64]">
                  {new Date(message.created_at).toLocaleString()}
                </time>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#e5d8bd]">
                {message.content}
              </p>
            </article>
          ))
        )}

        {sending && (
          <p className="px-2 py-2 text-xs text-[#c5a45e]">
            Игровой мастер обдумывает ответ…
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-lg border border-red-900/70 bg-red-950/30 p-2 text-xs text-red-300">
          {error}
        </p>
      )}

      <form onSubmit={handleSubmit} className="grid gap-2">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={2000}
          rows={3}
          placeholder="Опишите действие персонажа или обратитесь к игровому мастеру…"
          disabled={sending}
          className="w-full resize-y rounded-lg border border-[#4b3b27] bg-[#0e0c0a] px-3 py-2 text-sm text-[#eee0c2] outline-none placeholder:text-[#776b58] focus:border-[#9d782a] disabled:opacity-50"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-[#897b64]">
            {draft.length}/2000
          </span>
          <button
            type="submit"
            disabled={sending || !draft.trim() || draft.length > 2000}
            className="rounded-lg border border-[#9d782a] bg-gradient-to-b from-[#76551d] to-[#3b2b15] px-4 py-2 text-sm font-semibold text-[#f4dfaa] transition hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {sending ? "Ожидание ответа…" : "Отправить"}
          </button>
        </div>
      </form>
    </section>
  );
}
