import { profikApi } from "@/src/api/profikApi";
import { mockApi } from "@/src/test-utils/mockApi";
import { makeTestStore } from "@/src/test-utils/renderWithProviders";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { Provider } from "react-redux";
import { logError } from "@/src/utils/logger";
import { useAppPresence } from "./useAppPresence";

jest.mock("@/src/utils/logger", () => ({ logError: jest.fn() }));

/** Captures the AppState listeners, to play a trip to the background. */
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

async function appState(next: AppStateStatus) {
  await act(async () => {
    for (const listener of appStateListeners) listener(next);
  });
}

function presenceCalls(spy: jest.SpyInstance) {
  return spy.mock.calls.filter(([input]) =>
    (input as Request).url.endsWith("/users/me/presence"),
  );
}

async function renderPresence(token: string | null) {
  const store = makeTestStore({ auth: { token } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(
    ({ authToken }: { authToken: string | null }) => useAppPresence(authToken),
    { wrapper, initialProps: { authToken: token } },
  );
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
});

describe("useAppPresence", () => {
  it("tells the server the app was opened, as the signed-in user", async () => {
    const api = mockApi({ "POST /users/me/presence": { status: 204 } });

    await renderPresence("jwt-1");

    await waitFor(() => expect(presenceCalls(api)).toHaveLength(1));
    const request = presenceCalls(api)[0][0] as Request;
    expect(request.method).toBe("POST");
    expect(request.headers.get("authorization")).toBe("Bearer jwt-1");
  });

  it("tells it again on every return from the background", async () => {
    const api = mockApi({ "POST /users/me/presence": { status: 204 } });
    await renderPresence("jwt-1");
    await waitFor(() => expect(presenceCalls(api)).toHaveLength(1));

    await appState("background");
    await appState("active");

    await waitFor(() => expect(presenceCalls(api)).toHaveLength(2));
  });

  it("does not count a glance at the app switcher that never left", async () => {
    const api = mockApi({ "POST /users/me/presence": { status: 204 } });
    await renderPresence("jwt-1");
    await waitFor(() => expect(presenceCalls(api)).toHaveLength(1));

    // What iOS reports for the switcher, Control Center or a system prompt.
    await appState("inactive");
    await appState("active");

    expect(presenceCalls(api)).toHaveLength(1);
  });

  it("counts a return that passes through inactive on the way", async () => {
    const api = mockApi({ "POST /users/me/presence": { status: 204 } });
    await renderPresence("jwt-1");
    await waitFor(() => expect(presenceCalls(api)).toHaveLength(1));

    await appState("inactive");
    await appState("background");
    await appState("inactive");
    await appState("active");

    await waitFor(() => expect(presenceCalls(api)).toHaveLength(2));
  });

  it("sends nothing for a guest, at launch or on return", async () => {
    const api = mockApi({});

    await renderPresence(null);
    await appState("background");
    await appState("active");

    expect(api).not.toHaveBeenCalled();
  });

  it("reports once someone signs in", async () => {
    const api = mockApi({ "POST /users/me/presence": { status: 204 } });
    const view = await renderPresence(null);
    expect(api).not.toHaveBeenCalled();

    await view.rerender({ authToken: "jwt-2" });

    await waitFor(() => expect(presenceCalls(api)).toHaveLength(1));
  });

  it("treats being offline as nothing to report", async () => {
    const api = mockApi({
      "POST /users/me/presence": () => {
        throw new Error("Network request failed");
      },
    });

    await renderPresence("jwt-1");

    await waitFor(() => expect(presenceCalls(api)).toHaveLength(1));
    await act(async () => {});
    expect(logError).not.toHaveBeenCalled();
  });

  it("says nothing when the session ends under the request", async () => {
    let release: () => void = () => {};
    mockApi({
      "POST /users/me/presence": () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 204 });
        }),
    });
    const store = makeTestStore({ auth: { token: "jwt-1" } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    await renderHook(() => useAppPresence("jwt-1"), { wrapper });

    // What signing out, or a 401 anywhere, does to a request in flight.
    await act(async () => {
      store.dispatch(profikApi.util.resetApiState());
    });
    release();
    await act(async () => {});

    expect(logError).not.toHaveBeenCalled();
  });

  it("reports a broken endpoint once, not once per foreground", async () => {
    const api = mockApi({ "POST /users/me/presence": { status: 500 } });
    await renderPresence("jwt-1");
    await waitFor(() => expect(logError).toHaveBeenCalledTimes(1));

    await appState("background");
    await appState("active");
    await waitFor(() => expect(presenceCalls(api)).toHaveLength(2));
    await act(async () => {});

    expect(logError).toHaveBeenCalledTimes(1);
  });
});
