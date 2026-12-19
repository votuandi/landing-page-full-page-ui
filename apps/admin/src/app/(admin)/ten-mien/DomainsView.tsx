"use client";

import { useActionState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { SiteDomains } from "@solar/cms-ui";
import { change } from "./actions.ts";

export function DomainsView(props: Omit<ComponentProps<typeof SiteDomains>, "action" | "refreshAction" | "consoleMode">) {
  const [result, submit] = useActionState(change, {}, "/ten-mien");
  const router = useRouter();
  return <>
    {result.error && <p role="alert" className="text-danger">{result.error}</p>}
    {result.message && <p role="status" className="text-success">{result.message}</p>}
    <SiteDomains {...props} consoleMode={false} action={submit} refreshAction={router.refresh} />
  </>;
}
