# Settings pages and forms

Keep account settings out of Bot pages. Show one title, centred in the narrow navigation bar or aligned with the content on wide pages. Keep `data-settings-detail` and `data-settings-wide` on the frame. Wide content has a 960 px maximum width and 7.5% horizontal padding. Narrow pages use the chrome surface.

## Grouping and controls

Connector cards in chat and device settings share the same selection controls below. Keep the target device and requested scope visible. Allow remote management by the owner. Require presence only for the specific activation step imposed by the OS, browser or hardware. Show a recoverable fault in place and preserve the original request across retries.

Follow the [shared control rules](design-system.md#交互状态与控件变体) for colour, cursor, hover, focus and disabled states. Keep independent settings groups at least 32 px apart. The frame owns layout. It must leave row padding, dividers, typography and interaction states to the components.

- Use `ListGroup` for navigation and choices, including picker results inside an `Overlay`. Use one card surface with solid subtle hairlines between rows. Keep scrolling on the surrounding region and avoid extra borders. Use `ListValue` for readouts and a separate end action when only that action is interactive.
- Group related fields in `InlineCard`, or use `FormSection inline` when the group needs a heading or footer. Its horizontal inset matches `ListRow` at `--spacing-4`. Align a note label to its first line and keep the resize grip out of the card. Use boxed fields for standalone inputs and search.
- Use `Disclosure` for advanced settings, model options and activity details. Choose the list variant in a list, the icon variant beside another control and the inline variant inside padded content. Keep a single named button per disclosure. Collapsing must preserve unsaved values.
- Use `Checkbox` for an independent flag and `ListOption type="checkbox"` for multi-selection. They share the accent-filled check mark. Use a radio group for one choice or `Segmented` for a short set of alternatives.

## Saving and recovery

Standalone switches and single choices save immediately. Roll back failed changes and explain them locally. The local ChatGPT editor saves name and note on blur and saves model choices when selected. In a form with a Save button, changes to presets, switches and fields belong to the draft. Apply in the model picker updates that draft. Cancel discards only the picker changes.

For existing providers with explicit Save, enable it only while the draft differs from the saved values. New providers may submit for validation. Use a full-width Save below 640 px and align it to the right on larger screens. Back confirms discarding a dirty draft. Success returns, failure keeps the draft and error available for correction. Follow the [shared confirmation rules](design-system.md#操作与反馈) for destructive actions. Identify the object and any irreversible consequence in `ConfirmDialog`. If references block deletion, show the explanation and references in an `Overlay`.

Test empty and populated accounts, denied permissions, return from system settings and retry by keyboard and touch. In a choice row, clicking the label or its metadata selects the row. Refresh must preserve selection.

## ChatGPT on this computer

When you create an item, a subscription model already approved for the Bot uses its existing device connection and the regular cloud conversation. Its credentials stay on this computer. The picker shows each approved account and model once. You can use a model without Bot access for text on this computer. Selecting an item model leaves the default model and access grants unchanged.

Open the ChatGPT / Codex provider before signing in or edit an existing account. On desktop the `model-add-openai` settings card opens this editor. The network row accepts an HTTP listener on `127.0.0.1` or `localhost` with an explicit port. Test and save probes the login and model hosts without credentials. A failed test preserves the previous setting. Restore the default network to remove the override.

The proxy applies to all ChatGPT accounts for this user on this device. The browser handles sign-in using its own network settings. Keep the proxy and computer running for Bot requests. To verify access, sign in, select an available model and confirm the primary-model test. This spends subscription quota. A successful network probe alone does not verify model access.

Desktop text conversations keep their history on the original computer. The subscription sends the selected text to ChatGPT. An interrupted reply stays visible as a draft. Continuing uses the original goal, recent messages and as much history as fits. Switching subscription accounts requires confirmation before the new account can receive that history.

Completed replies share excerpts of the first request, latest request and final answer with the main Bot. The desktop records which fields were shortened. Retrying delivery resends the saved result without running the model again. Older conversations with sharing explicitly disabled remain private.
