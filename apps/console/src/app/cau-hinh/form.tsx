"use client";

import { SchemaForm, useSchemaForm, type FieldProps, type WidgetComponent } from "@solar/cms-ui";
import { SETTINGS, type PlatformSettings, type SettingKey } from "@solar/platform";
import { featureLabels, FEATURES, PLAN_IDS, plans, type Feature } from "@solar/plans";
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { saveSetting } from "./actions";
import { fieldName, settingCopy } from "./copy";

type SaveResult = Awaited<ReturnType<typeof saveSetting>>;
const groups = PLAN_IDS.map(id => ({ name: plans[id].name,
  features: FEATURES.filter(key => PLAN_IDS.find(plan => plans[plan].features.has(key)) === id) }));

function FeatureSwitches({ path, value }: FieldProps<Feature[]>) {
  const { update } = useSchemaForm();
  return <div className="space-y-6">
    {groups.map(group => <fieldset key={group.name} className="min-w-0">
      <legend className="text-sm font-semibold">Từ gói {group.name}</legend>
      <div className="mt-1 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
        {group.features.map(key => {
          const off = value.includes(key);
          return <label key={key} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 border-b border-line/15 py-2 text-sm">
            <span className="min-w-0 flex-1">{featureLabels[key]}</span>
            {off && <span aria-hidden className="font-semibold text-danger">Đang tắt</span>}
            <input type="checkbox" role="switch" checked={off} className="peer sr-only"
              onChange={event => update(path, event.target.checked ? [...value, key] : value.filter(name => name !== key))} />
            <span aria-hidden className="relative h-6 w-11 shrink-0 rounded-pill bg-line/25 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-pill after:bg-bg after:shadow-card after:transition-transform peer-checked:bg-danger peer-checked:after:translate-x-5 peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:after:transition-none" />
          </label>;
        })}
      </div>
    </fieldset>)}
  </div>;
}

function PlanSelect({ path, value, label }: FieldProps<string>) {
  const { update } = useSchemaForm(), id = useId();
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <select id={id} value={value} onChange={event => update(path, event.target.value)}>
      {PLAN_IDS.map(plan => <option key={plan} value={plan}>{plans[plan].name}</option>)}
    </select>
  </div>;
}

const widgets: Partial<Record<SettingKey, Partial<Record<string, WidgetComponent>>>> = {
  "features.disabled": { array: FeatureSwitches }, "site.defaults": { planId: PlanSelect },
};

/** The question to ask before a change that affects every site at once. */
function confirmation(key: SettingKey, saved: unknown, next: unknown) {
  if (key === "features.disabled") {
    const added = (next as Feature[]).filter(name => !(saved as Feature[]).includes(name)).map(name => featureLabels[name]);
    if (added.length) return "Tắt trên mọi site: " + added.join(", ") + "?";
  }
  if (key === "cms.maintenance" && (next as PlatformSettings["cms.maintenance"]).enabled && !(saved as PlatformSettings["cms.maintenance"]).enabled) {
    return "Bật bảo trì? Người dùng CMS của mọi site sẽ không lưu được thay đổi cho tới khi bạn tắt.";
  }
  if (key === "site.defaults") {
    const from = (saved as PlatformSettings["site.defaults"]).trialDays, to = (next as PlatformSettings["site.defaults"]).trialDays;
    if (to < from) return `Giảm số ngày dùng thử từ ${from} xuống ${to}? Site đã dùng thử quá ${to} ngày sẽ mất tính năng dùng thử ngay.`;
  }
}

const subscribe = () => () => {};

export function SettingForm<K extends SettingKey>({ settingKey, initial, initialVersion }: { settingKey: K; initial: PlatformSettings[K]; initialVersion: string | null }) {
  const [value, setValue] = useState<unknown>(initial);
  const [saved, setSaved] = useState<{ value: unknown; version: string | null }>({ value: initial, version: initialVersion });
  const [result, setResult] = useState<SaveResult | null>(null), [pending, setPending] = useState(false);
  const busy = useRef(false), edited = useRef(false);
  // Until React is ready an edit would be lost, so the fields stay disabled.
  const ready = useSyncExternalStore(subscribe, () => true, () => false);

  async function submit(data: unknown) {
    if (busy.current) return;
    const question = confirmation(settingKey, saved.value, data);
    if (question && !window.confirm(question)) return;
    busy.current = true; edited.current = false; setPending(true); setResult(null);
    try {
      const next = await saveSetting(settingKey, saved.version, data);
      if (next.ok) setSaved({ value: data, version: next.version });
      // Do not claim "saved" when the form has changed again meanwhile.
      setResult(next.ok && edited.current ? null : next);
    } catch { setResult({ ok: false, error: "Chưa lưu được do lỗi kết nối hoặc hệ thống. Hãy thử lại." }); }
    finally { busy.current = false; setPending(false); }
  }

  return <div aria-busy={pending}>
    <fieldset disabled={!ready} className="min-w-0">
      <SchemaForm schema={SETTINGS[settingKey].schema} value={value as never} labels={settingCopy[settingKey].labels} widgets={widgets[settingKey]}
        onChange={next => { edited.current = true; setValue(next); setResult(null); }} onSubmit={submit} submitLabel="Lưu" />
    </fieldset>
    <p role="status" className={pending || result?.ok ? "done mb-0 mt-4" : undefined}>{pending ? "Đang lưu…" : result?.ok ? "Đã lưu cấu hình." : ""}</p>
    {result && !result.ok && <div role="alert" className="notice mb-0 mt-4">
      <p>{result.error}</p>
      {result.errors ? <ul className="mt-2 list-disc pl-5">{Object.entries(result.errors).map(([path, message]) => <li key={path}>{[fieldName(settingKey, path), message].filter(Boolean).join(": ")}</li>)}</ul>
        : <a className="quiet" href="/cau-hinh">Tải lại trang</a>}
    </div>}
  </div>;
}
