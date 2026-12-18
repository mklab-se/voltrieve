import { useRef } from "react";
import type { Auth } from "../auth";
import type { Tab } from "../insights";
import { Dashboard } from "./Dashboard";
import { FlowMap } from "./FlowMap";
import { Ask } from "./Insights";
import { Loading, NoRole } from "./Notices";

export type Access = "checking" | "allowed" | "denied";

interface Props {
  access: Access;
  apiUrl: string;
  auth: Auth;
  tab?: Tab;
  liveMetricsUrl?: string;
  workbookUrl?: string;
  dealerUrl?: string;
  dealerScope?: string;
}

/** The page of a tab is created only when access is allowed: it is what asks the API. The streams of a page
 *  stop when another tab is shown. The flow map is the exception: once opened it keeps listening behind the
 *  other tabs, so that what happens meanwhile is there to show when the presenter comes back to it. */
export function Gate({ access, apiUrl, auth, tab = "live", liveMetricsUrl, workbookUrl, dealerUrl, dealerScope }: Props) {
  const flowOpened = useRef(false);
  if (access === "checking") return <Loading />;
  if (access === "denied") return <NoRole />;
  if (tab === "flow") flowOpened.current = true;
  return (
    <div className="panel" id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
      {tab === "ask" ? (
        <Ask apiUrl={apiUrl} auth={auth} />
      ) : tab === "flow" ? null : (
        <Dashboard apiUrl={apiUrl} auth={auth} liveMetricsUrl={liveMetricsUrl} workbookUrl={workbookUrl} />
      )}
      {flowOpened.current ? (
        <FlowMap apiUrl={apiUrl} auth={auth} dealerUrl={dealerUrl} dealerScope={dealerScope} active={tab === "flow"} />
      ) : null}
    </div>
  );
}
