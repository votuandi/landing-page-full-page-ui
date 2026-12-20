import http from "k6/http";
import { check, sleep } from "k6";
import { Counter } from "k6/metrics";

const failures = new Counter("responses_5xx");
const domain = __ENV.PLATFORM_DOMAIN || "platform.test";
const port = __ENV.HTTPS_PORT || 443;
const tenants = Number(__ENV.DEMO_COUNT || 1);

export const options = {
  vus: Number(__ENV.VUS || 2),
  duration: __ENV.DURATION || "90s",
  hosts: __ENV.TARGET_IP ? { [`*.${domain}`]: __ENV.TARGET_IP } : {},
  thresholds: {
    responses_5xx: ["count==0"],
    http_req_failed: ["rate==0"],
    checks: ["rate==1"],
    http_reqs: ["count>0"],
  },
};

export default function () {
  const index = (__ITER + __VU - 1) % tenants + 1;
  const host = `demo${index === 1 ? "" : index}.${domain}`;
  const response = http.get(`https://${host}:${port}/`, { redirects: 0, timeout: "10s" });
  failures.add(response.status >= 500 ? 1 : 0);
  const ok = check(response, { "200 Demo t15": r => r.status === 200 && r.body.includes("Demo t15") });
  if (__VU === 1 && __ITER === 0 && ok) console.log("DEMO_READY");
  sleep(0.25);
}
