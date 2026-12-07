import { Toggle } from "../../components";
import { Field, Section, Seg, useDraft } from "./parts";

/** Settings → Thanks and recap: in-character thanks for follows, subs, gifts and KICKs, and the end-of-stream recap. */
export function StreamSettings() {
  const stream = useDraft("stream");
  const s = stream.draft;
  if (!s) return null;
  return (
    <Section id="stream" title="Thanks and recap" note="CamelBot thanks supporters in chat and sums up each stream when it ends." dirty={stream.dirty} onSave={() => void stream.save()} onReset={stream.reset}>
      <Field label="Thank in chat" hint="Mix: Claude writes thanks for subs, gifts and KICKs (≈ $0.004 each), ready lines welcome followers.">
        <Seg
          label="Thanks"
          value={s.thanks}
          onChange={(v) => stream.set({ thanks: v })}
          options={[
            ["off", "Off"],
            ["lines", "Ready lines"],
            ["mix", "Mix"],
            ["ai", "All Claude"],
          ]}
        />
      </Field>
      <Field wide label="Thank for" hint="Several at once (a follow wave, a gift bomb) get one line together.">
        <span className="row" style={{ flexWrap: "wrap", gap: 12 }}>
          <Toggle checked={s.thankFollows} onChange={(v) => stream.set({ thankFollows: v })} label="Follows" />
          <Toggle checked={s.thankSubs} onChange={(v) => stream.set({ thankSubs: v })} label="Subs" />
          <Toggle checked={s.thankGifts} onChange={(v) => stream.set({ thankGifts: v })} label="Gifted subs" />
          <Toggle checked={s.thankKicks} onChange={(v) => stream.set({ thankKicks: v })} label="KICKs" />
          <Toggle checked={s.thankDonations} onChange={(v) => stream.set({ thankDonations: v })} label="Donations" />
        </span>
      </Field>
      <Field label="Thanks only while live">
        <Toggle checked={s.thanksOnlyLive} onChange={(v) => stream.set({ thanksOnlyLive: v })} label="" />
      </Field>
      <Field label="Recap when the stream ends" hint="Posted in chat; always kept on Overview → Last stream.">
        <Toggle checked={s.recap} onChange={(v) => stream.set({ recap: v })} label="" />
      </Field>
    </Section>
  );
}
