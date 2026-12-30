import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ReceiptText, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import type { CompanyGiasContract } from "@/lib/api";
import { ContractDescription } from "./ContractDescription";

type Role = CompanyGiasContract["role"];
type GiasRoleSummary = { count: number; amounts: Record<string, string>; without_amount: number };
type Summary = Record<Role, GiasRoleSummary> & {
  total: number;
  customer_index_count?: number | null;
  provider_index_count?: number | null;
};
type Page = { items: CompanyGiasContract[]; matched: number };

const roles = { customer: "Заказчик", provider: "Поставщик" } as const;
export const pageSize = 10;
const number = new Intl.NumberFormat("ru-BY");

// Keep the decimal string from PostgreSQL intact even above Number.MAX_SAFE_INTEGER.
function money(value: string | number | null | undefined, unit?: string | null) {
  if (value == null) return "—";
  const [whole, cents = ""] = String(value).split(".");
  const amount = whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") + "," + cents.padEnd(2, "0");
  return amount + (unit ? " " + unit : " (валюта не указана)");
}

const stateLabels: Record<string, string> = {
  ACTIVE: "Действует",
  ACCEPTED: "Принят",
  CANCELLED: "Отменён",
  COMPLETED: "Исполнен",
  CREATED: "Создан",
  REPOSTED: "Размещён",
  TERMINATED: "Расторгнут",
};

const currencyCodes: Record<string, string> = {
  "933": "BYN",
  BYN: "BYN",
  "840": "USD",
  USD: "USD",
  "978": "EUR",
  EUR: "EUR",
  "643": "RUB",
  RUB: "RUB",
};

function RoleRow({ role, summary, select }: {
  role: Role; summary: GiasRoleSummary; select: (role: Role) => void;
}) {
  if (!summary.count) return null;
  const amounts = Object.entries(summary.amounts);
  return <tr className="border-b border-border/50 last:border-0">
    <th scope="row" className="py-2 pl-2 text-left font-medium sm:pl-3">
      <button type="button" className="text-primary underline-offset-4 hover:underline" onClick={() => select(role)}>
        {roles[role]}
      </button>
    </th>
    <td className="px-1 text-right">{number.format(summary.count)}</td>
    <td className="py-2 pl-1 pr-2 text-right font-medium [overflow-wrap:anywhere] sm:pr-3">
      {amounts.length ? amounts.map(([unit, amount]) => <div key={unit}>{money(amount, unit)}</div>) : "—"}
      {summary.without_amount > 0 && <div className="text-xs font-normal text-muted-foreground">
        Без суммы или валюты: {summary.without_amount}
      </div>}
    </td>
  </tr>;
}

function ContractList({ items, unp }: { items: CompanyGiasContract[]; unp: number }) {
  return <ul className="divide-y divide-border/60 border-y border-border/60 text-sm">
    {items.map(item => (
      <li key={item.contract_id} className="grid gap-1 py-3 md:grid-cols-[7rem_minmax(0,1.3fr)_minmax(0,1fr)_auto] md:gap-4">
        <div className="flex items-center gap-2 text-xs text-muted-foreground md:block">
          <time className="block text-sm tabular-nums text-foreground" dateTime={item.contract_date || undefined}>
            {item.contract_date?.split("-").reverse().join(".") || "Без даты"}
          </time>
          {roles[item.role]}
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <ContractDescription href={`/contracts/${item.contract_id}?fromUnp=${unp}`}
            title={item.title || "Открыть договор"} />
          <div className="mt-1 text-xs text-muted-foreground">
            {item.registration_number || item.contract_number || "Без номера"}
            {item.state && <> · {stateLabels[item.state] || item.state}</>}
            {item.detail_status && item.detail_status !== "fetched" && " · Детали пока недоступны"}
          </div>
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          {item.counterparty_name || (!item.counterparty_unp && "Контрагент не указан")}
          {item.counterparty_unp && <div className="text-xs text-muted-foreground">УНП {item.counterparty_unp}</div>}
        </div>
        <div className="font-semibold tabular-nums md:text-right">{money(item.price, item.currency_code)}</div>
      </li>
    ))}
  </ul>;
}

export function useContractList(loading: boolean) {
  const location = useLocation();
  const card = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(location.hash === "#gias-contracts");
  const [role, setRole] = useState<Role>();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const waiting = input.trim() !== query;

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => {
      setQuery(input.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [input, waiting]);

  useEffect(() => {
    if (location.hash !== "#gias-contracts" || loading) return;
    setExpanded(true);
    // Sections above the contracts finish loading independently. Keep the
    // deep link aligned during that initial layout, until the reader takes over.
    const align = () => card.current?.scrollIntoView({ block: "start", behavior: "instant" });
    const frame = window.requestAnimationFrame(align);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(align);
    observer?.observe(document.body);
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"];
    function stop() {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.clearTimeout(timeout);
      inputs.forEach(event => window.removeEventListener(event, stop, true));
    }
    const timeout = window.setTimeout(stop, 5000);
    inputs.forEach(event => window.addEventListener(event, stop, { capture: true, passive: true }));
    return stop;
  }, [location.hash, location.key, loading]);

  function chooseRole(next?: Role) {
    setExpanded(true);
    setRole(next);
    setOffset(0);
  }

  function move(next: number) {
    setOffset(next);
    list.current?.scrollIntoView({ block: "start" });
  }

  return { card, list, expanded, setExpanded, role, chooseRole, input, setInput, query, waiting, offset, move };
}

function ContractPagination({ offset, page, move }: { offset: number; page: Page; move: (offset: number) => void }) {
  const current = Math.floor(offset / pageSize) + 1;
  const pages = Math.ceil(page.matched / pageSize);
  if (offset > 0 && !page.items.length) {
    return <Button type="button" variant="outline" size="sm" onClick={() => move(0)}>На первую страницу</Button>;
  }
  if (pages <= 1) return null;
  return <nav aria-label="Страницы договоров" className="flex flex-wrap items-center justify-between gap-3 text-sm tabular-nums">
    <span aria-live="polite">{offset + 1}–{offset + page.items.length} из {number.format(page.matched)}</span>
    <form key={current} className="flex flex-wrap items-center gap-2" onSubmit={event => {
      event.preventDefault();
      const target = Number(new FormData(event.currentTarget).get("page"));
      if (Number.isInteger(target) && target >= 1 && target <= pages) move((target - 1) * pageSize);
    }}>
      <label className="flex items-center gap-2">
        Страница
        <input aria-label="Номер страницы" name="page" type="number" inputMode="numeric" min={1} max={pages}
          required defaultValue={current} onFocus={event => event.currentTarget.select()}
          className="h-9 w-20 rounded-lg border border-input bg-background px-2 text-sm focus-visible:outline-primary" />
        из {number.format(pages)}
      </label>
      <Button type="submit" variant="outline" size="sm">Перейти</Button>
    </form>
    <div className="flex gap-1">
      <Button type="button" variant="outline" size="sm" aria-label="Первая страница" disabled={!offset}
        onClick={() => move(0)}><ChevronsLeft /></Button>
      <Button type="button" variant="outline" size="sm" aria-label="Предыдущая страница" disabled={!offset}
        onClick={() => move(offset - pageSize)}><ChevronLeft /></Button>
      <Button type="button" variant="outline" size="sm" aria-label="Следующая страница" disabled={current >= pages}
        onClick={() => move(offset + pageSize)}><ChevronRight /></Button>
      <Button type="button" variant="outline" size="sm" aria-label="Последняя страница" disabled={current >= pages}
        onClick={() => move((pages - 1) * pageSize)}><ChevronsRight /></Button>
    </div>
  </nav>;
}

export function ContractPanel({ controls, companyUnp, summary, page, retry, limited }: {
  controls: ReturnType<typeof useContractList>;
  companyUnp: number;
  summary?: Summary;
  page?: Page;
  retry?: () => void;
  limited?: boolean;
}) {
  const { card, list, expanded, setExpanded, role, chooseRole, input, setInput, waiting, offset, move } = controls;
  const progress = summary ? (["customer", "provider"] as const).flatMap(side => {
    const total = summary[`${side}_index_count`];
    const loaded = summary[side].count;
    if (total == null || loaded >= total) return [];
    const label = side === "customer" ? "заказчика" : "поставщика";
    return [`В роли ${label} загружено ${number.format(loaded)} из ${number.format(total)} договоров ГИАС.`];
  }) : [];
  return <Card id="gias-contracts" ref={card} className="scroll-mt-6 space-y-3 p-4 sm:px-7 sm:py-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle className="flex flex-wrap items-center gap-2 text-lg sm:text-xl">
        <ReceiptText aria-hidden className="h-5 w-5 text-primary" />
        Сведения о договорах
        <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium tracking-normal text-primary">ГИАС</span>
      </CardTitle>
      {!!summary?.total && <button type="button" className="flex items-center gap-1 py-1 text-sm font-medium text-primary hover:underline"
        aria-expanded={expanded} aria-controls="gias-contract-list" onClick={() => setExpanded(!expanded)}>
        {expanded ? "Свернуть" : "Подробнее"}
        <ChevronDown aria-hidden className={`h-4 w-4 ${expanded ? "rotate-180" : ""}`} />
      </button>}
    </div>
    {!summary && <p role="status" className="text-sm text-muted-foreground">Загружаем договоры…</p>}
    {summary && (summary.total ? (
      <table className="w-full table-fixed text-xs tabular-nums sm:text-sm" aria-label="Загруженные договоры по ролям">
        <thead className="bg-primary/10">
          <tr>
            <th scope="col" className="w-[33%] rounded-l-lg py-2 pl-2 text-left font-medium sm:pl-3">Роль</th>
            <th scope="col" className="w-[21%] px-1 text-right font-medium">Кол-во</th>
            <th scope="col" className="rounded-r-lg pr-2 text-right font-medium sm:pr-3">Сумма</th>
          </tr>
        </thead>
        <tbody>
          <RoleRow role="customer" summary={summary.customer} select={chooseRole} />
          <RoleRow role="provider" summary={summary.provider} select={chooseRole} />
        </tbody>
      </table>
    ) : !progress.length && <p className="text-sm text-muted-foreground">В базе пока нет договоров по этому УНП.</p>)}
    {limited && <p className="text-xs text-muted-foreground">
      В досье показаны 100 последних договоров. Суммы и поиск учитывают только эти договоры.
    </p>}
    {!!progress.length && <div className="text-xs leading-relaxed text-muted-foreground">
      {progress.map(line => <p key={line}>{line}</p>)}
      {!!summary?.total && <p>Суммы рассчитаны по загруженным договорам.</p>}
    </div>}
    {!!summary?.total && <div ref={list} id="gias-contract-list" hidden={!expanded} className="scroll-mt-6 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div role="group" aria-label="Роль компании" className="flex flex-wrap gap-1">
          {([undefined, "customer", "provider"] as const).map(value => (
            <Button key={value || "all"} type="button" size="sm" variant={role === value ? "solid" : "ghost"}
              className="px-2.5" aria-pressed={role === value} onClick={() => chooseRole(value)}>
              {value ? roles[value] : "Все"}
            </Button>
          ))}
        </div>
        <label className="relative block sm:w-80">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input type="search" maxLength={200} value={input} onChange={event => setInput(event.target.value)}
            aria-label="Поиск по договорам" placeholder="Номер, предмет, контрагент, УНП"
            className="h-9 w-full rounded-xl border border-input bg-background/70 pl-9 pr-3 text-sm focus-visible:outline-primary" />
        </label>
      </div>
      {waiting || (!page && !retry) ? <p role="status" className="text-sm">Загружаем договоры…</p>
        : retry ? <p role="alert" className="text-sm">Не удалось загрузить список.{" "}
          <button type="button" className="text-primary underline" onClick={retry}>Повторить</button>
        </p> : page && <>
          {page.items.length ? <ContractList items={page.items} unp={companyUnp} />
            : <p role="status" className="text-sm text-muted-foreground">
              {offset ? "Список обновился, эта страница больше недоступна." : "По заданным условиям договоров нет."}
            </p>}
          <ContractPagination offset={offset} page={page} move={move} />
        </>}
    </div>}
  </Card>;
}

// The profile response contains up to 100 rows, UTC timestamps without an offset
// and numeric currency codes. Keep its totals scoped to those rows.
const minskDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Minsk" });
function contractDay(value: CompanyGiasContract["contract_date"]) {
  if (!value || /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const utc = new Date(/Z$|[+-]\d\d:\d\d$/.test(value) ? value : value + "Z");
  return Number.isNaN(utc.getTime()) ? null : minskDate.format(utc);
}

function profileContracts(contracts: CompanyGiasContract[]) {
  const empty = (): GiasRoleSummary => ({ count: 0, amounts: {}, without_amount: 0 });
  const summary: Summary = { customer: empty(), provider: empty(), total: contracts.length };
  const totals = { customer: new Map<string, bigint>(), provider: new Map<string, bigint>() };
  const items = contracts.map(contract => {
    const code = contract.currency_code?.trim().toUpperCase() || "";
    const unit = currencyCodes[code] || code;
    const side = summary[contract.role];
    side.count++;
    const price = contract.price;
    const match = price == null ? null : /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(String(price));
    if (match && unit) {
      const byUnit = totals[contract.role];
      const cents = BigInt(match[1] + match[2] + (match[3] || "").padEnd(2, "0"));
      byUnit.set(unit, (byUnit.get(unit) ?? BigInt(0)) + cents);
    } else {
      side.without_amount++;
    }
    return { ...contract, currency_code: unit, contract_date: contractDay(contract.contract_date) };
  });
  for (const role of ["customer", "provider"] as const) {
    for (const [unit, cents] of totals[role]) {
      const digits = String(cents).replace("-", "").padStart(3, "0");
      summary[role].amounts[unit] = (cents < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
    }
  }
  items.sort((a, b) => (b.contract_date || "").localeCompare(a.contract_date || ""));
  return { items, summary };
}

export function GiasContractsSection({ contracts, companyUnp }: {
  contracts: CompanyGiasContract[];
  companyUnp: number;
}) {
  const controls = useContractList(false);
  const { role, query, offset } = controls;
  const { items, summary } = useMemo(() => profileContracts(contracts), [contracts]);
  const needle = query.toLocaleLowerCase("ru");
  const matches = items.filter(item => (!role || item.role === role) && (!needle || [
    item.title, item.counterparty_name, item.counterparty_unp, item.registration_number, item.contract_number,
  ].some(value => String(value ?? "").toLocaleLowerCase("ru").includes(needle))));
  const page = { matched: matches.length, items: matches.slice(offset, offset + pageSize) };
  return <ContractPanel controls={controls} companyUnp={companyUnp} summary={summary}
    page={page} limited={contracts.length >= 100} />;
}
