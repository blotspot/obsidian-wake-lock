import { vi } from "vitest";

vi.mock("utils/helper", () => ({
  Log: { d: vi.fn(), e: vi.fn() },
}));

Object.defineProperty(globalThis, "activeDocument", {
  configurable: true,
  value: document,
});