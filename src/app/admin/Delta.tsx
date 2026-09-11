/**
 * How this number compares with the one before it.
 *
 * A figure on its own cannot be read. 62 machines handled is a good day or a bad
 * one entirely depending on yesterday, and the dashboard used to make everyone
 * hold yesterday in their head.
 *
 * **Direction is coloured, not judgement — except where the direction has an
 * obvious sign.** More machines tested, cleaned or shipped is better. More
 * machines *pulled from stock* is worse, so that tile is inverted rather than
 * left to imply that a record day for scrapping was a good one.
 *
 * A period with nothing to compare against says so rather than printing "+100%"
 * off a base of zero, which is the shape of every misleading dashboard number.
 */
export function Delta({
  now,
  before,
  /** true where a fall is the good outcome — scrap, losses, time taken. */
  lowerIsBetter = false,
  /** "yesterday", "the 7 days before" — so the number can be read. */
  label,
  dark = false,
}: {
  now: number;
  before: number;
  lowerIsBetter?: boolean;
  label: string;
  dark?: boolean;
}) {
  const diff = now - before;
  /* **The two surfaces had these the wrong way round.** `slate-500` on the navy
     panel is 2.4:1 and `slate-400` on the blue-white pane is 3.4:1 — both under
     the floor, and this is 11px type. The darker grey belongs on the light pane
     and the lighter one on the navy, which is the swap here. Every comparison on
     the hero was unreadable from more than an arm's length away. */
  const muted = dark ? "text-slate-400" : "text-slate-500";

  if (before === 0 && now === 0) {
    return <div className={`mt-0.5 text-[11px] ${muted}`}>none {label} either</div>;
  }
  if (before === 0) {
    /* Everything is an improvement on nothing, and a percentage off zero is
       meaningless. Say what happened instead. */
    return <div className={`mt-0.5 text-[11px] ${muted}`}>none {label}</div>;
  }
  if (diff === 0) {
    return <div className={`mt-0.5 text-[11px] ${muted}`}>same as {label}</div>;
  }

  const up = diff > 0;
  const good = lowerIsBetter ? !up : up;
  const pct = Math.round((Math.abs(diff) / before) * 100);
  const tone = good
    ? dark ? "text-emerald-400" : "text-emerald-700"
    : dark ? "text-amber-400" : "text-amber-700";

  return (
    <div className={`mt-0.5 text-[11px] ${muted}`}>
      <span className={`font-bold ${tone}`}>
        {up ? "▲" : "▼"} {up ? "+" : "−"}
        {Math.abs(diff)}
      </span>{" "}
      <span className={tone}>({pct}%)</span> vs {label}
    </div>
  );
}
