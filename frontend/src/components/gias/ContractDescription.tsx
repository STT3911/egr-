import { useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";

export function ContractDescription({ title, href }: { title: string; href: string }) {
  const id = useId();
  const text = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const el = text.current!;
    const measure = () => {
      if (!el.clientHeight) return;
      const limit = expanded ? 3 * parseFloat(getComputedStyle(el).lineHeight) : el.clientHeight;
      if (!Number.isFinite(limit)) return;
      const long = el.scrollHeight > limit + 1;
      setOverflows(long);
      if (!long) setExpanded(false);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [title, expanded]);

  function toggle() {
    if (expanded && text.current && text.current.getBoundingClientRect().top < 0) {
      text.current.scrollIntoView({ block: "start" });
    }
    setExpanded(!expanded);
  }

  return <>
    <Link to={href} target="_blank" rel="noopener noreferrer"
      className="inline-flex max-w-full items-start gap-1 align-top font-medium text-primary underline-offset-4 hover:underline">
      <span ref={text} id={id} className={`min-w-0 scroll-mt-6 leading-5 [overflow-wrap:anywhere] ${expanded ? "block" : "line-clamp-3"}`}>
        {title}
      </span>
      <ArrowUpRight aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="sr-only"> (открыть договор в новой вкладке)</span>
    </Link>
    {overflows && <button type="button" aria-controls={id} aria-expanded={expanded}
      className="mt-1 block text-xs font-medium text-foreground underline decoration-muted-foreground/60 underline-offset-4 hover:text-primary"
      onClick={toggle}>
      {expanded ? "Свернуть описание" : "Показать полностью"}
    </button>}
  </>;
}
