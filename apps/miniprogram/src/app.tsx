import { useDidHide, useDidShow } from "@tarojs/taro";
import type { PropsWithChildren } from "react";
import { useEffect } from "react";
import { bootstrapSession, client, resumeRealtime, suspendRealtime } from "./lib/runtime";
import "./styles/index.scss";

export default function App({ children }: PropsWithChildren) {
	useEffect(() => {
		void bootstrapSession();
		return client.startSessionRenewal();
	}, []);
	useDidShow(() => {
		void resumeRealtime();
	});
	useDidHide(() => {
		suspendRealtime();
	});
	return children;
}
