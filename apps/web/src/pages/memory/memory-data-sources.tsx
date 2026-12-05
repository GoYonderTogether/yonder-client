import { ListGroup, ListRow } from "@yonder/ui-components";
import { useConnectors } from "@yonder/ui-data";
import { Plug } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

/** 「数据来源」: where the memory comes from. The connectors themselves live in Me; this only leads there. */
export function DataSourcesEntry() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const connectors = useConnectors({ apple: true, android: true });
	const count = connectors.data?.items.length ?? 0;
	return (
		<ListGroup>
			<ListRow
				leading={<Plug size={18} aria-hidden="true" />}
				title={t("memory.dataSources")}
				subtitle={
					connectors.data ? t(count ? "memory.dataSourcesConnected" : "memory.dataSourcesNone", { count }) : undefined
				}
				chevron
				onClick={() => navigate("/me/connectors")}
			/>
		</ListGroup>
	);
}
