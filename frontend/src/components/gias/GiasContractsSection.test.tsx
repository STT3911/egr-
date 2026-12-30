/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { CompanyGiasContract } from "@/lib/api";
import { GiasContractsSection } from "./GiasContractsSection";

const row: CompanyGiasContract = {
  role: "provider", contract_id: "one", title: "Трактор", counterparty_unp: 300200187,
  contract_date: "2026-12-22T21:00:00", price: 89_244, currency_code: "933",
};
function show(contracts: CompanyGiasContract[]) {
  render(<MemoryRouter><GiasContractsSection contracts={contracts} companyUnp={100316761} /></MemoryRouter>);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("expands only the overflowing title, preserves the link and adjusts when the width changes", () => {
  let narrow = true;
  const observers = new Set<() => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe() { observers.add(this.callback); }
    disconnect() { observers.delete(this.callback); }
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(60);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return narrow && this.textContent?.startsWith("Длинное") ? 140 : 60;
  });
  const title = "Длинное описание " + "условия поставки ".repeat(20).trim();
  show([row, { ...row, contract_id: "two", title }]);
  fireEvent.click(screen.getByRole("button", { name: "Подробнее" }));
  const description = screen.getByText(title);
  const button = screen.getByRole("button", { name: "Показать полностью" });
  expect(button.getAttribute("aria-controls")).toBe(description.id);
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(description.classList.contains("line-clamp-3")).toBe(true);
  expect(description.closest("a")?.getAttribute("href")).toBe("/contracts/two?fromUnp=100316761");
  fireEvent.click(button);
  expect(button.textContent).toBe("Свернуть описание");
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(description.classList.contains("line-clamp-3")).toBe(false);
  expect(screen.getByText("Трактор").classList.contains("line-clamp-3")).toBe(true);
  fireEvent.click(button);
  expect(description.classList.contains("line-clamp-3")).toBe(true);
  narrow = false;
  act(() => observers.forEach(callback => callback()));
  expect(screen.queryByRole("button", { name: "Показать полностью" })).toBeNull();
});

it("uses the supplied profile only, with Minsk dates, separate currencies and a counterparty search", async () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  show([row, { ...row, contract_id: "b", currency_code: "BYN", price: 0.12 },
    { ...row, contract_id: "c", currency_code: "840", price: 0.15, counterparty_unp: 100316761 },
    { ...row, contract_id: "d", price: null, role: "customer" }]);
  const table = within(screen.getByRole("table"));
  expect(table.getByText("89 244,12 BYN")).toBeTruthy();
  expect(table.getByText("0,15 USD")).toBeTruthy();
  expect(table.getByText("Без суммы или валюты: 1")).toBeTruthy();
  fireEvent.click(table.getByRole("button", { name: "Поставщик" }));
  expect(screen.getAllByText("23.12.2026")).toHaveLength(3);
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "100316761" } });
  expect(await screen.findAllByRole("listitem")).toHaveLength(1);
  expect(request).not.toHaveBeenCalled();
});

it("follows a direct link during layout changes only until user input", () => {
  const scroll = vi.fn();
  const original = Element.prototype.scrollIntoView;
  const callbacks = new Map<Element, () => void>();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe(target: Element) { callbacks.set(target, this.callback); }
    disconnect() { callbacks.forEach((value, key) => { if (value === this.callback) callbacks.delete(key); }); }
  });
  Element.prototype.scrollIntoView = scroll;
  try {
    render(<MemoryRouter initialEntries={["/company/100316761#gias-contracts"]}>
      <GiasContractsSection contracts={[row]} companyUnp={100316761} />
    </MemoryRouter>);
    callbacks.get(document.body)?.();
    expect(scroll).toHaveBeenCalledWith({ block: "start", behavior: "instant" });
    fireEvent.wheel(window);
    expect(callbacks.has(document.body)).toBe(false);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});

it("labels the capped profile and pages through it without additional requests", () => {
  const scroll = vi.fn();
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = scroll;
  try {
    show(Array.from({ length: 100 }, (_, i) => ({ ...row, contract_id: String(i) })));
    expect(screen.getByText(/100 последних договоров/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Подробнее" }));
    expect(screen.getByText("1–10 из 100")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Следующая страница" }));
    expect(screen.getByText("11–20 из 100")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(10);
  } finally {
    Element.prototype.scrollIntoView = original;
  }
});
