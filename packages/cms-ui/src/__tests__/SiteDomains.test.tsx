import { button, click, mount } from "./dom.ts";
import { act, useState } from "react";
import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SiteDomains, DomainNotice } from "../SiteDomains.tsx";

const row = { id: "1", hostname: "client.vn", status: "pending", isPrimary: false, platform: false,
  sslProvider: "caddy", checkPending: false, lastCheckedAt: null, verificationToken: "unique-token" } as const;
const props = { rows: [row], used: 1, limit: 3, enabled: true, canManage: true, consoleMode: true,
  platformDomain: "host.vn", provider: "caddy" as const, action: async () => {}, refreshAction: async () => {} };

test("DNS instructions remain readable without JS and include all registrar guides", () => {
  const html = renderToStaticMarkup(<SiteDomains {...props} vpsIp="192.0.2.1" />);
  for (const text of ["sites.host.vn", "192.0.2.1", "CNAME", "_solar-verify.client.vn", "unique-token", "TXT",
    "Mắt Bão", "PA Việt Nam", "Nhân Hòa", "iNET", "Tenten", "Cloudflare", "<svg", "Chờ xác minh", "Chưa kiểm tra"]) {
    assert.ok(html.includes(text), text);
  }
  assert.match(renderToStaticMarkup(<SiteDomains {...props} />), /ALIAS/);
});

test("only active rows enable primary, Cloudflare recommends www", async () => {
  for (const status of ["pending", "verified", "error", "active"] as const) {
    const view = await mount(<SiteDomains {...props} rows={[{ ...row, hostname: "www.client.vn", status, sslProvider: "cloudflare" }]} />);
    try {
      assert.equal(button(view.container, "Đặt làm tên miền chính").disabled, status !== "active");
      assert.match(view.container.textContent!, /Đề xuất/);
    } finally { view.unmount(); }
  }
});

test("read-only, disabled, full, platform and removed states", () => {
  for (const change of [{ canManage: false }, { enabled: false }]) {
    assert.doesNotMatch(renderToStaticMarkup(<SiteDomains {...props} {...change} />), /<form/);
  }
  const html = renderToStaticMarkup(<SiteDomains {...props} limit={1} consoleMode={false}
    rows={[{ ...row, platform: true, isPrimary: true }, { ...row, id: "2", status: "removed" }]} />);
  assert.doesNotMatch(html, /unique-token|<form/);
  assert.match(html, /Đã gỡ/);
});

test("E15-S03 a former subdomain shows its redirect deadline and cannot become primary", () => {
  const alias = { ...row, platform: true, status: "active" as const };
  assert.match(renderToStaticMarkup(<SiteDomains {...props} limit={1} rows={[alias]} />), /Đặt làm tên miền chính/);
  const html = renderToStaticMarkup(<SiteDomains {...props} limit={1} rows={[{ ...alias, redirectUntil: "2027-03-25T17:00:00.000Z" }]} />);
  assert.match(html, /Chuyển hướng đến 26\/3\/2027/);
  assert.doesNotMatch(html, /Đặt làm tên miền chính/);
});

test("clipboard failure gives manual fallback and refresh stops at unmount", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const refreshAction = t.mock.fn(async () => {});
  const view = await mount(<SiteDomains {...props} refreshAction={refreshAction} />);
  try {
    await click(button(view.container, /Sao chép/));
    assert.match(view.container.textContent!, /thủ công/);
    t.mock.timers.tick(15000);
    assert.equal(refreshAction.mock.callCount(), 1);
  } finally { view.unmount(); }
  t.mock.timers.tick(30000);
  assert.equal(refreshAction.mock.callCount(), 1);
});

test("feedback accepts only known codes", () => {
  assert.equal(renderToStaticMarkup(<DomainNotice error="constructor" ok="unexpected" />), "");
  assert.match(renderToStaticMarkup(<DomainNotice ok="add" />), /Đã thêm tên miền/);
});

test("copy actions use the exact DNS names and values", async () => {
  const copied: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => copied.push(text) } });
  const view = await mount(<SiteDomains {...props} vpsIp="192.0.2.1" />);
  try {
    for (const element of view.container.querySelectorAll("details button")) await click(element);
    assert.deepEqual(copied, ["www", "sites.host.vn", "@", "192.0.2.1", "_solar-verify.client.vn", "unique-token"]);
    assert.match(view.container.textContent!, /Đã sao chép/);
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
    view.unmount();
  }
});

for (const status of ["error", "active"] as const) test(`recheck ${status} without pending siblings refreshes until results arrive`, async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const original = globalThis.FormData;
  globalThis.FormData = window.FormData;
  t.after(() => { globalThis.FormData = original; });
  const refreshed = t.mock.fn();
  function Fixture() {
    const [phase, setPhase] = useState("idle");
    const rows = ["client.vn", "www.client.vn"].map((hostname, index) => ({
      ...row, hostname, id: String(index + 1), status: !index && phase === "done" ? "active" as const : status,
      checkPending: !index && phase === "requested", lastCheckedAt: !index && phase === "done" ? "2026-12-18T02:00:00Z" : null,
    }));
    return <SiteDomains {...props} rows={rows} action={data => {
      assert.equal(data.get("operation"), "check");
      assert.equal(data.get("domainId"), "1");
      setPhase("requested");
    }} refreshAction={() => { refreshed(); setPhase("done"); }} />;
  }
  const view = await mount(<Fixture />);
  try {
    t.mock.timers.tick(15000);
    assert.equal(refreshed.mock.callCount(), 0);
    await click(button(view.container, "Kiểm tra ngay"));
    await act(async () => t.mock.timers.tick(15000));
    assert.equal(refreshed.mock.callCount(), 1);
    const apex = view.container.querySelector("article")!;
    assert.match(apex.textContent!, /Đang hoạt động/);
    assert.match(apex.textContent!, /Lần kiểm tra gần nhất/);
    t.mock.timers.tick(30000);
    assert.equal(refreshed.mock.callCount(), 1);
  } finally { view.unmount(); }
});

test("Cloudflare defaults to www, only console can remove a non-primary pair", () => {
  const pair = ["client.vn", "www.client.vn"].map(hostname => ({ ...row, id: hostname, hostname, sslProvider: "cloudflare" as const }));
  const html = renderToStaticMarkup(<SiteDomains {...props} rows={pair} vpsIp="192.0.2.1" />);
  assert.match(html, /chuyển hướng/);
  assert.match(html, /Apex Proxying/);
  assert.doesNotMatch(html, /ALIAS|192.0.2.1/);
  assert.equal(html.match(/value="remove"/g)?.length, 1);
  for (const change of [{ consoleMode: false }, { canManage: false }, { rows: [row] },
    { rows: [pair[0]!] }, { enabled: false },
    ...[{ platform: true }, { status: "removed" as const }, { sslProvider: "caddy" as const }]
      .map(change => ({ rows: [pair[0]!, { ...pair[1]!, ...change }] })),
    ...pair.map(primary => ({ rows: pair.map(item => ({ ...item, isPrimary: item === primary })) }))]) {
    assert.doesNotMatch(renderToStaticMarkup(<SiteDomains {...props} rows={pair} {...change} />), /value="remove"/);
  }
});

test("Cloudflare redirect apex stops polling once www is active, except on manual check or provisioning", async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  for (const [provisioned, checkPending, wwwPending] of [
    [false, false, false], [true, false, false], [false, true, false], [false, false, true],
  ] as const) {
    const refreshAction = t.mock.fn(async () => {});
    const apex = { ...row, sslProvider: "cloudflare" as const, cloudflareProvisioned: provisioned, checkPending };
    const www = { ...apex, id: "2", hostname: "www.client.vn", checkPending: false,
      status: wwwPending ? "pending" as const : "active" as const };
    const view = await mount(<SiteDomains {...props} rows={[apex, www]} refreshAction={refreshAction} />);
    try {
      t.mock.timers.tick(30000);
      assert.equal(refreshAction.mock.callCount(), provisioned || checkPending || wwwPending ? 2 : 0);
      const badge = view.container.querySelector("article [aria-live]")!;
      assert.equal(badge.textContent, provisioned ? "Chờ xác minh" : "Mặc định chuyển hướng sang www");
    } finally { view.unmount(); }
  }
});

test("persistent primary failure explains manual recovery", () => {
  const html = renderToStaticMarkup(<SiteDomains {...props} rows={[{ ...row, isPrimary: true, status: "error", primaryWarning: true }]} />);
  assert.match(html, /lỗi hơn 24 giờ/);
  assert.match(html, /tên miền nền tảng/);
});
