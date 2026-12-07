import { incomingTrackingToken, makeTrackingLinkReceiver } from "./tracking-app-link";

const host = "https://tracking.domigoo.test";

it("opens only a token on the configured HTTPS tracking page", () => {
  expect(incomingTrackingToken(host + "/tracking/Pedido-1", host)).toBe("Pedido-1");
  expect(incomingTrackingToken(host + "/tracking/abc%5f123/", host)).toBe("abc_123");
  expect(incomingTrackingToken(host + "/tracking/Pedido-1", null)).toBeNull();
  for (const trial of [
    "Pedido-1",
    "javascript:alert(1)",
    "http://tracking.domigoo.test/tracking/a",
    "https://tracking.domigoo.test.other.test/tracking/a",
    "https://tracking.domigoo.test:8443/tracking/a",
    "https://x@tracking.domigoo.test/tracking/a",
    host + "/dashboard",
    host + "/tracking/a/b",
    host + "/tracking/%2F",
    host + "/tracking/a?pin=123",
    host + "/tracking/a#",
    host + "/tracking/a?x=b",
  ])
    expect(incomingTrackingToken(trial, host)).toBeNull();
});

it("handles cold and warm links and does not replace a new order with a delayed launch link", () => {
  const opened: string[] = [];
  const cold = makeTrackingLinkReceiver(host, (token) => opened.push(token));
  cold.initial(host + "/tracking/first");
  cold.incoming(host + "/tracking/next");
  cold.incoming(host + "/bad");
  expect(opened).toEqual(["first", "next"]);
  const late = makeTrackingLinkReceiver(host, (token) => opened.push(token));
  late.incoming(host + "/tracking/current");
  late.initial(host + "/tracking/old");
  expect(opened).toEqual(["first", "next", "current"]);
});
