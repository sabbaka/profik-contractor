import * as Sentry from "@sentry/react-native";
import { logError } from "@/src/utils/logger";
import { isReportableMarkError, recordMarkError } from "./activityMarkErrors";

jest.mock("@/src/utils/logger", () => ({ logError: jest.fn() }));

beforeEach(() => jest.clearAllMocks());

describe("isReportableMarkError", () => {
  it("stays quiet about a phone with no network", () => {
    expect(isReportableMarkError({ status: "FETCH_ERROR" })).toBe(false);
    expect(isReportableMarkError({ status: "TIMEOUT_ERROR" })).toBe(false);
  });

  it("stays quiet about a request aborted by the session ending", () => {
    expect(
      isReportableMarkError({ name: "AbortError", message: "Aborted" }),
    ).toBe(false);
  });

  it("stays quiet about a 401, which signs the user out elsewhere", () => {
    expect(isReportableMarkError({ status: 401, data: {} })).toBe(false);
  });

  it("reports the server answering wrongly", () => {
    expect(isReportableMarkError({ status: 500, data: {} })).toBe(true);
    expect(isReportableMarkError({ status: 404, data: {} })).toBe(true);
    expect(isReportableMarkError(new Error("boom"))).toBe(true);
    expect(isReportableMarkError(undefined)).toBe(true);
  });
});

describe("recordMarkError", () => {
  it("reports the first real failure and says so", () => {
    const error = { status: 500, data: {} };

    expect(recordMarkError(error, "presence", false)).toBe(true);
    expect(logError).toHaveBeenCalledWith(error, "presence");
    expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
  });

  it("leaves a breadcrumb, not a second report, for a repeat", () => {
    expect(recordMarkError({ status: 500 }, "presence", true)).toBe(true);

    expect(logError).not.toHaveBeenCalled();
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith({
      category: "activity.presence",
      level: "warning",
      message: "mark not sent",
      data: { name: undefined, status: 500 },
    });
  });

  it("leaves a breadcrumb for a failure nobody can act on", () => {
    expect(recordMarkError({ status: "FETCH_ERROR" }, "jobView", false)).toBe(
      false,
    );

    expect(logError).not.toHaveBeenCalled();
    expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "activity.jobView",
        data: { name: undefined, status: "FETCH_ERROR" },
      }),
    );
  });
});
