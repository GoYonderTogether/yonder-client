import { ICON_SIZE } from "@yonder/ui-tokens";
import alipay from "./alipay.svg";

export function AlipayIcon() {
	return <img src={alipay} width={ICON_SIZE.md} height={ICON_SIZE.md} className="shrink-0" alt="" aria-hidden="true" />;
}
