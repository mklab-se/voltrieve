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

/** The page of a tab is created only when access is allowed: it is what asks the API. Only one tab's
 *  page exists at a time, so its streams stop when another tab is shown. */
export function Gate({ access, apiUrl, auth, tab = "live", liveMetricsUrl, workbookUrl, dealerUrl, dealerScope }: Props) {
  if (access === "checking") return <Loading />;
  if (access === "denied") return <NoRole />;
  return (
    <div className="panel" id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
      {tab === "ask" ? (
        <Ask apiUrl={apiUrl} auth={auth} />
      ) : tab === "flow" ? (
        <FlowMap apiUrl={apiUrl} auth={auth} dealerUrl={dealerUrl} dealerScope={dealerScope} />
      ) : (
        <Dashboard apiUrl={apiUrl} auth={auth} liveMetricsUrl={liveMetricsUrl} workbookUrl={workbookUrl} />
      )}
    </div>
  );
}
