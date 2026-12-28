import { vi } from "vitest";

vi.mock("utils/helper", () => ({
  Log: { d: vi.fn(), e: vi.fn() },
}));
