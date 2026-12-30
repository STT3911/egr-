/** @vitest-environment jsdom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { CompanyProfile } from "@/lib/api";
import { CompanyDossierOverview } from "../CompanyDossierOverview";
import { CompanyContracts, useCompanyContracts } from "./CompanyContracts";

const unp = 100027309;
const item = {
  contract_id: "abc", title: "Светильники медицинские", role: "customer",
  price: "50.00", currency_code: "BYN", contract_date: "2026-12-29",
  counterparty_name: "Дельта", counterparty_unp: 300202483,
};
const empty = { count: 0, amounts: {}, without_amount: 0 };
const data = {
  unp, customer: { count: 10, amounts: { BYN: "500.00" }, without_amount: 0 },
  provider: { count: 1, amounts: { EUR: "9007199254740993.99" }, without_amount: 0 },
  customer_index_count: 5071, total: 11, matched: 11,
  items: Array.from({ length: 10 }, (_, i) => ({ ...item, contract_id: "abc" + i })),
};
const profile = { unp, gias_contracts: [item], names: [], addresses: [], ved: [] } as unknown as CompanyProfile;
function Fixture() {
  const initial = useCompanyContracts(unp, true);
  return <>
    <CompanyDossierOverview profile={profile} risk={null} taxDebt={null} giasTotal={initial.data?.total} />
    <CompanyContracts initial={initial} companyUnp={unp} preview={profile.gias_contracts!} />
  </>;
}

function show(hash: string, ...responses: unknown[]) {
  const fetcher = vi.fn(async () => ({ ok: true, json: async () => responses.shift() }));
  vi.stubGlobal("fetch", fetcher);
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={["/company/" + unp + hash]}><Fixture /></MemoryRouter>
  </QueryClientProvider>);
  return { fetcher, scroll };
}

const originalScroll = Element.prototype.scrollIntoView;
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Element.prototype.scrollIntoView = originalScroll;
});

it("shows summary before expansion, separates currencies and opens via the overview", async () => {
  const { fetcher, scroll } = show("", data);
  const table = await screen.findByRole("table");
  expect(within(table).getByText("500,00 BYN")).toBeTruthy();
  expect(within(table).getByText("9 007 199 254 740 993,99 EUR")).toBeTruthy();
  expect(screen.getByText(/загружено 10 из 5 071/)).toBeTruthy();
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(scroll).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("link", { name: /Договоры ГИАС 11/ }));
  await waitFor(() => expect(scroll).toHaveBeenCalled());
  expect(screen.getByRole("searchbox")).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("opens a deep link after loading, pages, filters by role, and searches from page one", async () => {
  const last = { ...item, role: "provider", contract_id: "xyz", title: "Поставка" };
  const { fetcher, scroll } = show("#gias-contracts", data, { ...data, items: [last] },
    { ...data, matched: 1, items: [last] }, { ...data, matched: 0, items: [] });
  await waitFor(() => expect(scroll).toHaveBeenCalled());
  expect(screen.getByText("1–10 из 11")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
  expect(await screen.findByText("11–11 из 11")).toBeTruthy();
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining("offset=10"), expect.anything());
  expect(screen.getByRole("link", { name: /Поставка/ }).getAttribute("href")).toBe("/contracts/xyz?fromUnp=100027309");
  fireEvent.click(within(screen.getByRole("table")).getByRole("button", { name: "Поставщик" }));
  await screen.findByText("Поставка");
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining("role=provider&offset=0"), expect.anything());
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "999" } });
  expect(await screen.findByText(/По заданным условиям/)).toBeTruthy();
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining("role=provider&q=999&offset=0"), expect.anything());
  expect(screen.getByText("500,00 BYN")).toBeTruthy();
});

it("does not turn a discovery count into a list of contracts", async () => {
  show("", { ...data, customer: empty, provider: empty, total: 0, matched: 0, items: [] });
  expect(await screen.findByText(/загружено 0 из 5 071/)).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("button", { name: "Подробнее" })).toBeNull();
});

it("jumps past the profile preview, opens the last page and resets the search to offset zero", async () => {
  const many = { ...data, total: 5074, matched: 5074, customer: { ...data.customer, count: 5073 } };
  const last = { ...many, items: many.items.slice(0, 4) };
  const { fetcher } = show("#gias-contracts", many, many, last, { ...many, matched: 1, items: [item] });
  const page = await screen.findByRole("spinbutton", { name: "Номер страницы" });
  fireEvent.change(page, { target: { value: "11" } });
  fireEvent.click(screen.getByRole("button", { name: "Перейти" }));
  expect(await screen.findByText("101–110 из 5 074")).toBeTruthy();
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining("offset=100&limit=10"), expect.anything());
  fireEvent.click(screen.getByRole("button", { name: "Последняя страница" }));
  expect(await screen.findByText("5071–5074 из 5 074")).toBeTruthy();
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining("offset=5070&limit=10"), expect.anything());
  expect(screen.getAllByRole("listitem")).toHaveLength(4);
  expect(screen.getByRole("button", { name: "Следующая страница" }).hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "300202483" } });
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
  expect(fetcher).toHaveBeenLastCalledWith(expect.stringContaining("q=300202483&offset=0&limit=10"), expect.anything());
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(screen.queryByText(/100 последних договоров/)).toBeNull();
});

it("keeps supplier discovery separate from buyer progress and verified totals", async () => {
  show("", { ...data, provider_index_count: 355 });
  expect(await screen.findByText(/В роли поставщика загружено 1 из 355/)).toBeTruthy();
  expect(screen.getByText(/В роли заказчика загружено 10 из 5 071/)).toBeTruthy();
  expect(screen.getByRole("link", { name: /Договоры ГИАС 11/ })).toBeTruthy();
});

it("rejects foreign results and keeps the existing preview on API failure", async () => {
  show("", { ...data, unp: 123456789 }, data);
  expect(await screen.findByText(/Сводка ГИАС недоступна/)).toBeTruthy();
  expect(screen.getByText("Сведения о договорах")).toBeTruthy();
  expect(within(screen.getByRole("table")).getByText("50,00 BYN")).toBeTruthy();
  fireEvent.click(screen.getByText("Повторить"));
  expect(await screen.findByText("500,00 BYN")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
