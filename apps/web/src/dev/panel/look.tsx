import { useLocalePreference, useTheme } from "@yonder/ui-data";
import type { ThemeChoice } from "@yonder/ui-tokens";

type Width = "full" | "390" | "820";

export function Look({ width, setWidth }: { width: Width; setWidth: (width: Width) => void }) {
	const { choice, setChoice } = useTheme();
	const { locale, setLocale } = useLocalePreference();
	return (
		<details open>
			<summary>外观与语言</summary>
			<div className="dev-panel-fields">
				<label>
					主题
					<select value={choice} onChange={(event) => setChoice(event.target.value as ThemeChoice)}>
						<option value="system">跟随系统</option>
						<option value="light">浅色</option>
						<option value="dark">深色</option>
					</select>
				</label>
				<label>
					语言
					<select value={locale} onChange={(event) => setLocale(event.target.value === "zh-CN" ? "zh-CN" : "en")}>
						<option value="zh-CN">简体中文</option>
						<option value="en">English</option>
					</select>
				</label>
				<label>
					视口宽度
					<select value={width} onChange={(event) => setWidth(event.target.value as Width)}>
						<option value="full">全宽</option>
						<option value="390">390 px（手机）</option>
						<option value="820">820 px（平板）</option>
					</select>
				</label>
			</div>
		</details>
	);
}
