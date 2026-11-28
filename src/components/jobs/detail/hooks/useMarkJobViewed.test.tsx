import { mockApi } from "@/src/test-utils/mockApi";
import {
  makeTestStore,
  TEST_TOKEN,
} from "@/src/test-utils/renderWithProviders";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { Provider } from "react-redux";
import { logError } from "@/src/utils/logger";
import { useMarkJobViewed } from "./useMarkJobViewed";

jest.mock("@/src/utils/logger", () => ({ logError: jest.fn() }));

const VIEW = "POST /jobs/job-1/view";

let appStateListeners: ((state: AppStateStatus) => void)[] = [];

function setCurrentState(state: AppStateStatus) {
  Object.defineProperty(AppState, "currentState", {
    configurable: true,
    value: state,
  });
}

async function appState(next: AppStateStatus) {
  setCurrentState(next);
  await act(async () => {
    for (const listener of appStateListeners) listener(next);
  });
}

function viewCalls(spy: jest.SpyInstance, jobId = "job-1") {
  return spy.mock.calls.filter(([input]) =>
    (input as Request).url.endsWith(`/jobs/${jobId}/view`),
  );
}

interface Props {
  jobId: string | undefined;
  enabled: boolean;
}

async function renderViewed(initialProps: Props, token: string | null) {
  const store = makeTestStore({ auth: { token } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook((props: Props) => useMarkJobViewed(props), {
    wrapper,
    initialProps,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  appStateListeners = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation(((
    _type: string,
    listener: (state: AppStateStatus) => void,
  ) => {
    appStateListeners.push(listener);
    return {
      remove: () => {
        appStateListeners = appStateListeners.filter((l) => l !== listener);
      },
    };
  }) as never);
  setCurrentState("active");
});

describe("useMarkJobViewed", () => {
  it("records the view once the job is on screen", async () => {
    const api = mockApi({ [VIEW]: { status: 204 } });

    await renderViewed({ jobId: "job-1", enabled: true }, TEST_TOKEN);

    await waitFor(() => expect(viewCalls(api)).toHaveLength(1));
    const request = viewCalls(api)[0][0] as Request;
    expect(request.method).toBe("POST");
    expect(request.headers.get("authorization")).toBe(`Bearer ${TEST_TOKEN}`);
  });

  it("waits until the job has loaded", async () => {
    const api = mockApi({ [VIEW]: { status: 204 } });
    const view = await renderViewed(
      { jobId: "job-1", enabled: false },
      TEST_TOKEN,
    );
    await act(async () => {});
    expect(api).not.toHaveBeenCalled();

    await view.rerender({ jobId: "job-1", enabled: true });

    await waitFor(() => expect(viewCalls(api)).toHaveLength(1));
  });

  it("records it once, however often the screen re-renders", async () => {
    const api = mockApi({ [VIEW]: { status: 204 } });
    const view = await renderViewed(
      { jobId: "job-1", enabled: true },
      TEST_TOKEN,
    );
    await waitFor(() => expect(viewCalls(api)).toHaveLength(1));

    await view.rerender({ jobId: "job-1", enabled: true });
    await appState("background");
    await appState("active");
    await act(async () => {});

    expect(viewCalls(api)).toHaveLength(1);
  });

  it("records another job as its own view", async () => {
    const api = mockApi({
      [VIEW]: { status: 204 },
      "POST /jobs/job-2/view": { status: 204 },
    });
    const view = await renderViewed(
      { jobId: "job-1", enabled: true },
      TEST_TOKEN,
    );
    await waitFor(() => expect(viewCalls(api)).toHaveLength(1));

    await view.rerender({ jobId: "job-2", enabled: true });

    await waitFor(() => expect(viewCalls(api, "job-2")).toHaveLength(1));
  });

  it("sends nothing for a guest browsing without an account", async () => {
    const api = mockApi({});

    await renderViewed({ jobId: "job-1", enabled: true }, null);
    await act(async () => {});

    expect(api).not.toHaveBeenCalled();
  });

  it("does not count a job loaded behind a backgrounded app, until it is back", async () => {
    const api = mockApi({ [VIEW]: { status: 204 } });
    setCurrentState("background");

    await renderViewed({ jobId: "job-1", enabled: true }, TEST_TOKEN);
    await act(async () => {});
    expect(api).not.toHaveBeenCalled();

    await appState("active");
    await waitFor(() => expect(viewCalls(api)).toHaveLength(1));
  });

  it("tries again after a failure, on the next return to the app", async () => {
    let fail = true;
    const api = mockApi({ [VIEW]: () => ({ status: fail ? 500 : 204 }) });
    await renderViewed({ jobId: "job-1", enabled: true }, TEST_TOKEN);
    await waitFor(() => expect(logError).toHaveBeenCalledTimes(1));

    fail = false;
    await appState("background");
    await appState("active");

    await waitFor(() => expect(viewCalls(api)).toHaveLength(2));
  });

  it("treats being offline as nothing to report", async () => {
    const api = mockApi({
      [VIEW]: () => {
        throw new Error("Network request failed");
      },
    });

    await renderViewed({ jobId: "job-1", enabled: true }, TEST_TOKEN);

    await waitFor(() => expect(viewCalls(api)).toHaveLength(1));
    await act(async () => {});
    expect(logError).not.toHaveBeenCalled();
  });
});
