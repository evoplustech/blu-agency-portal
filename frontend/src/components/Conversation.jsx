import { useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGet, useApi, useAct, useMe, fmt, qs } from "@/lib/api";
import { inputCls } from "@/components/bits";

// One private thread per campaign and agency; with slotId it shows comments on that slot only.
export default function Conversation({ campaignId, agencyId, slotId, tz }) {
  const me = useMe();
  const api = useApi();
  const act = useAct();
  const [body, setBody] = useState("");
  const { data } = useGet(`/messages${qs({ campaign_id: campaignId, agency_id: agencyId, slot_id: slotId })}`, { refetchInterval: 20000 });
  const send = async () => {
    if (await act(() => api.post("/messages", { campaign_id: campaignId, agency_id: agencyId, slot_id: slotId || null, body }))) setBody("");
  };
  return (
    <div data-testid="conversation">
      <div className="max-h-80 space-y-3 overflow-y-auto">
        {!data?.length && <p className="text-sm text-slate-500">No messages yet.</p>}
        {data?.map((m) => (
          <div key={m.id} data-testid="conversation-message" className={`rounded-md border px-3 py-2 text-sm ${m.author_id === me.user_id ? "border-[#0B1B3C]/25 bg-[#0B1B3C]/[0.06]" : "border-[#DED8CC] bg-[#F3EFE7]"}`}>
            <p className="text-xs font-semibold text-slate-700">{m.author_name} <span className="font-normal text-slate-400">· {m.author_role === "coordinator" ? "Agency" : "BluBridge"} · {fmt(m.created_at, tz)}</span></p>
            <p className="mt-1 whitespace-pre-wrap text-slate-800">{m.body}</p>
          </div>
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        <textarea data-testid="conversation-input" rows={2} className={inputCls} placeholder="Write a message" value={body} onChange={(e) => setBody(e.target.value)} />
        <Button data-testid="conversation-send-button" disabled={!body.trim()} className="self-end bg-[#0B1B3C] hover:bg-[#15295A]" onClick={send}><Send className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}
