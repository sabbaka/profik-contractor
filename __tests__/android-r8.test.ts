/**
 * @jest-environment node
 */
import { join } from "path";

/**
 * Play flagged the Android release ("DEX code optimization is below our
 * threshold", obfuscation 1%, fix by February 2027): R8 was off, because the
 * Expo template leaves it off unless `gradle.properties` turns it on.
 *
 * This resolves the config the way `expo prebuild` does, in introspection
 * mode — every plugin runs, nothing is written to disk — and reads the
 * properties the template's app/build.gradle looks for.
 */
const root = join(__dirname, "..");

async function resolvedGradleProperties(): Promise<Map<string, string>> {
  // Not a direct dependency: it comes with expo's CLI, and the import fails
  // first if an SDK bump stops hoisting it.
  const { getPrebuildConfigAsync } = require("@expo/prebuild-config");
  const { compileModsAsync } = require("expo/config-plugins");
  const { exp } = await getPrebuildConfigAsync(root, {
    platforms: ["android"],
  });
  const config = await compileModsAsync(exp, {
    projectRoot: root,
    introspect: true,
    platforms: ["android"],
    assertMissingModProviders: false,
  });
  const items: { type: string; key?: string; value?: string }[] =
    config._internal.modResults.android.gradleProperties;
  return new Map(
    items
      .filter((item) => item.type === "property" && item.key)
      .map((item) => [item.key as string, item.value ?? ""]),
  );
}

describe("Android release build", () => {
  it("runs R8: minifies the code and shrinks resources", async () => {
    const properties = await resolvedGradleProperties();
    expect(properties.get("android.enableMinifyInReleaseBuilds")).toBe("true");
    expect(properties.get("android.enableShrinkResourcesInReleaseBuilds")).toBe(
      "true",
    );
  }, 30000);
});
