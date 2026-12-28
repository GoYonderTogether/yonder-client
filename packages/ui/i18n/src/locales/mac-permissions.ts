export const macPermissionsEn = {
	manage: "System permissions",
	enable: "Enable permission",
	openSettings: "Open settings",
	failed: "Could not open this permission. Try again.",
	status: {
		granted: "Enabled",
		off: "Not enabled",
		unknown: "Status unavailable",
	},
	microphone: { description: "Microphone for voice input and recording" },
	screenRecording: { title: "Screen Recording", description: "Screen Recording for screenshots" },
	accessibility: { title: "Accessibility", description: "Accessibility for desktop control" },
	notifications: { description: "Notifications for new messages" },
	diskAccess: { description: "Full Disk Access for files protected by macOS" },
	startup: {
		title: "Startup and background",
		login: "Open at login",
		approve: "Approve in System Settings",
		unavailable: "Login item status unavailable",
		background: "Allow background running",
		backgroundHint: "Closing the window keeps it running in the menu bar.",
	},
};

export const macPermissionsZhCN: typeof macPermissionsEn = {
	manage: "系统授权",
	enable: "开启权限",
	openSettings: "打开设置",
	failed: "无法打开此权限，请重试。",
	status: {
		granted: "已开启",
		off: "未开启",
		unknown: "无法读取状态",
	},
	microphone: { description: "麦克风，用于语音输入和录音" },
	screenRecording: { title: "屏幕录制", description: "录屏，用于截屏" },
	accessibility: { title: "辅助功能", description: "辅助功能，用于操作桌面应用" },
	notifications: { description: "通知，用于接收新消息提醒" },
	diskAccess: { description: "完全磁盘访问，用于访问受 macOS 保护的文件" },
	startup: {
		title: "启动与后台运行",
		login: "登录时启动",
		approve: "在系统设置中开启",
		unavailable: "无法读取登录项状态",
		background: "允许后台运行",
		backgroundHint: "关闭窗口后仍在菜单栏运行。",
	},
};
