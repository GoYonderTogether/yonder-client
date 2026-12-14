import Taro from "@tarojs/taro";

export type Subscription = "idle" | "accepted" | "settings" | "unavailable" | "failed";

export function subscriptionTemplate() {
	const id = typeof YONDER_MINI_SUBSCRIBE_TEMPLATE_ID === "string" ? YONDER_MINI_SUBSCRIBE_TEMPLATE_ID : "";
	return process.env.TARO_ENV === "weapp" && id && typeof Taro.requestSubscribeMessage === "function" ? id : undefined;
}

// Deliberately call the native prompt in the tap, without an async settings preflight.
// A saved preference is not a receipt for a new one-time subscription.
export async function subscribeOnce(id: string): Promise<Subscription> {
	try {
		// Taro 4.3.3 also marks Alipay's entityIds as required. WeChat uses only tmplIds.
		const result = await Taro.requestSubscribeMessage({ tmplIds: [id] } as Taro.requestSubscribeMessage.Option);
		if (!("errCode" in result)) {
			switch (result[id]) {
				case "accept":
					return "accepted";
				case "reject":
					return "settings";
				case "ban":
				case "filter":
					return "unavailable";
			}
		}
	} catch {
		// A disabled global switch can reject the request without a template result.
	}
	try {
		const { subscriptionsSetting } = await Taro.getSetting({ withSubscriptions: true });
		if (subscriptionsSetting?.mainSwitch === false || subscriptionsSetting?.itemSettings?.[id] === "reject")
			return "settings";
	} catch {
		// Unknown host errors do not imply consent.
	}
	return "failed";
}

export async function subscriptionSettings(id: string): Promise<Subscription> {
	try {
		const { subscriptionsSetting } = await Taro.openSetting({ withSubscriptions: true });
		if (subscriptionsSetting?.mainSwitch === false || subscriptionsSetting?.itemSettings?.[id] === "reject")
			return "settings";
		return subscriptionsSetting?.itemSettings?.[id] === "ban" ? "unavailable" : "idle";
	} catch {
		return "settings";
	}
}
