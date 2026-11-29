import { expect, layer } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Browser } from "../support/browser.ts";
import { TestLive, withCase } from "../support/case.ts";
import { Organization, Resource } from "../support/contracts.ts";
import { startFreshSelfHost } from "../support/managed-server.ts";
import { Target } from "../support/platform.ts";
import { scenarios } from "../test-plan.ts";

const password = "Synthetic-multi-org-password-2026";

layer(TestLive, { excludeTestServices: true })("Self-host multiple organizations", (it) => {
  it.effect(scenarios.selfHostMultipleOrganizations.title, (context) =>
    withCase(
      context,
      Effect.gen(function* () {
        const browser = yield* Browser;
        const origin = yield* startFreshSelfHost(yield* Target);
        const post = (step: string, path: string, data: unknown) =>
          browser.use(step, (page) =>
            page.context().request.post(`${origin}/api/auth/${path}`, {
              headers: { origin },
              data,
            }),
          );
        const setup = yield* post("Create the original administrator", "self-host/setup", {
          name: "Original owner",
          email: "owner@example.test",
          password,
          organizationName: "Original organization",
        });
        expect(setup.status()).toBe(200);
        const organizations = () =>
          Effect.gen(function* () {
            const response = yield* browser.use("List this user's organizations", (page) =>
              page.context().request.get(`${origin}/api/auth/organization/list`),
            );
            expect(response.status()).toBe(200);
            return yield* browser
              .use("Read organization identities", () => response.json())
              .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Organization))));
          });
        const original = (yield* organizations())[0];
        if (original === undefined)
          throw new Error("Setup did not create the original organization");
        yield* browser.use("Open the original dashboard", (page) =>
          page.goto(`${origin}/org/${original.slug}/apps`),
        );
        yield* browser.use("Open the organization switcher", (page) =>
          page
            .getByRole("button", { name: "Organization: Original organization", exact: true })
            .click(),
        );
        yield* browser.use("Create another organization", (page) =>
          page.getByRole("menuitem", { name: "Create organization", exact: true }).click(),
        );
        yield* browser.use("Name the second organization", (page) =>
          page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Second organization"),
        );
        yield* browser.use("Save the second organization", (page) =>
          page.getByRole("button", { name: "Create organization", exact: true }).click(),
        );
        yield* browser.use("The second dashboard opens", (page) =>
          page.waitForURL(`${origin}/org/second-organization/apps`),
        );
        const both = yield* organizations();
        expect(both).toHaveLength(2);
        expect(both).toContainEqual(original);
        const second = both.find((organization) => organization.slug === "second-organization");
        if (second === undefined) throw new Error("The second organization was not created");
        yield* browser.use("Open the second organization's switcher", (page) =>
          page
            .getByRole("button", { name: "Organization: Second organization", exact: true })
            .click(),
        );
        yield* browser.use("Select the original organization", (page) =>
          page.getByRole("menuitemradio", { name: "Original organization", exact: true }).click(),
        );
        yield* browser.use("The original organization opens", (page) =>
          page.waitForURL(`${origin}/org/${original.slug}/apps`),
        );
        yield* browser.checkpoint("Self-host switches between two organizations");
        yield* browser.use("Leave the dashboard", (page) => page.goto("about:blank"));
        yield* browser.use("End the first session", (page) => page.context().clearCookies());
        expect(
          (yield* post("Anonymous users cannot create organizations", "organization/create", {
            name: "Unauthorized organization",
            slug: "unauthorized",
            keepCurrentActiveOrganization: true,
          })).status(),
        ).toBe(401);
        expect(
          (yield* post("Owner signs in with two organizations present", "sign-in/email", {
            email: "owner@example.test",
            password,
          })).status(),
        ).toBe(200);
        expect(yield* organizations()).toHaveLength(2);
        const invitationResponse = yield* post(
          "Invite a user only to the second organization",
          "organization/invite-member",
          {
            organizationId: second.id,
            email: "second-only@example.test",
            role: "member",
          },
        );
        expect(invitationResponse.status()).toBe(200);
        const invitation = Schema.decodeUnknownSync(Resource)(
          yield* browser.use("Read the invitation ID", () => invitationResponse.json()),
        );
        yield* browser.use("Leave the owner's session", (page) => page.context().clearCookies());
        expect(
          (yield* post("Wrong email cannot claim the invitation", "self-host/register", {
            name: "Wrong person",
            email: "wrong@example.test",
            password,
            invitation: invitation.id,
          })).status(),
        ).toBe(403);
        expect(
          (yield* post("Register the invited second-organization member", "self-host/register", {
            name: "Second-only member",
            email: "second-only@example.test",
            password,
            invitation: invitation.id,
          })).status(),
        ).toBe(200);
        expect(yield* organizations()).toEqual([second]);
        const accessStatus = (step: string, path: string) =>
          browser.use(step, (page) =>
            page
              .context()
              .request.get(`${origin}${path}`)
              .then((response) => response.status()),
          );
        expect(
          yield* accessStatus(
            "Read the member's own organization",
            `/api/organizations/${second.id}/access`,
          ),
        ).toBe(200);
        expect(
          yield* accessStatus(
            "Reject access to the other organization",
            `/api/organizations/${original.id}/access`,
          ),
        ).toBe(403);
        expect(
          yield* accessStatus(
            "Reject the other organization's inventory",
            `/api/organizations/${original.id}/inventory`,
          ),
        ).toBe(403);
        yield* browser.use("End the invited member's session", (page) =>
          page.context().clearCookies(),
        );
        expect(
          (yield* post("A second-organization-only user can sign in again", "sign-in/email", {
            email: "second-only@example.test",
            password,
          })).status(),
        ).toBe(200);
        expect(yield* organizations()).toEqual([second]);
        expect(
          (yield* post("Setup cannot be repeated", "self-host/setup", {
            name: "Another administrator",
            email: "another@example.test",
            password,
            organizationName: "Third",
          })).status(),
        ).toBe(403);
        const signup = yield* post("Public signup remains disabled", "sign-up/email", {
          name: "Uninvited",
          email: "uninvited@example.test",
          password,
        });
        expect(signup.status()).toBe(400);
        expect(
          yield* browser.use("Read the public-signup refusal", () => signup.json()),
        ).toMatchObject({
          code: "EMAIL_PASSWORD_SIGN_UP_DISABLED",
        });
      }),
    ),
  );
});
