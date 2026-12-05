import type { Goal } from "@yonder/protocol";
import { Button, Card, CardBody, CardFooter, CardHeader } from "@yonder/ui-components";
import { useTranslation } from "react-i18next";

/** One suggestion from the Bot: what it would do, and the three things the owner can answer. */
export function IdeaCard({
	goal,
	busy,
	onAdopt,
	onIgnore,
	onTalk,
}: {
	goal: Goal;
	busy: boolean;
	onAdopt: () => void;
	onIgnore: () => void;
	onTalk: () => void;
}) {
	const { t } = useTranslation();
	return (
		<Card>
			<CardHeader title={goal.title} />
			<CardBody className="line-clamp-2">{goal.outcome}</CardBody>
			<CardFooter>
				<Button size="sm" variant="secondary" disabled={busy} onClick={onAdopt}>
					{t("ideas.adopt")}
				</Button>
				<Button size="sm" variant="ghost" disabled={busy} onClick={onIgnore}>
					{t("ideas.ignore")}
				</Button>
				<Button size="sm" variant="ghost" onClick={onTalk}>
					{t("ideas.talk")}
				</Button>
			</CardFooter>
		</Card>
	);
}
