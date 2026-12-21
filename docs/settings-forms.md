# Settings pages and forms

Every page under 「我」, every chat-settings drawer page and every Bot settings page follows these
rules. They come from Apple's grouped lists (lists and tables, HIG), WeChat's grouped cells
(WeUI `weui-cells`) and the QQ/WeChat settings habits users already have. The shared pieces live in
`@yonder/ui-components` (`ListGroup`, `ListRow`, `ListSwitch`, `ListOption`, `FormSection`) so a
page never draws its own version.

## Page

- The page title lives in the top bar only, centred, with back on the left. The body never repeats it.
- One optional sentence under the top bar says what the page changes, in caption text.
- A page does one job. A setting that belongs to the whole account is not on a single Bot's page.

## Sections

- Content is cut into sections, and a section is a card: one rounded block holding its rows, filled
  with `--color-bg-card` so it contrasts with the surface under it (grey on a white page, white on
  the grey 「我」 directory). A section's title sits above the card, caption size, tertiary colour,
  the way a grouped list labels a block (iOS, WeChat); a page with one section, and a section
  holding a lone action (delete, sign out), skip the title.
- Rows inside a section are separated by a dashed line; the last row has none.
- Sections stand at least 32 px apart (a following section adds its own top margin to the column
  gap); rows inside a section have no gap.
- An explanation of the whole section goes in its footer, under the card, in caption text.

## Rows

| The user wants to        | Row                                                                | Where the result shows                                        |
| ------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------- |
| open another page        | title, optional current value on the right, chevron                | the next page                                                 |
| turn something on or off | title and a switch (`ListSwitch`); saves at once                   | the switch; a failure puts it back and says why under the row |
| pick one of several      | one row per choice with a check mark (`ListOption`); saves at once | the check mark, then 「已保存」 under the section             |
| see a status             | title and value (`ListValue`), not tappable                        | the value                                                     |
| run an action            | title in accent colour, no chevron                                 | the row's own status or a dialog                              |
| delete or leave          | title in danger colour, alone in the last section                  | a confirmation dialog first                                   |

Checkboxes are for picking several items in a list (members, files), never for a setting.

## Forms (pages that are edited and saved)

- Fields are grouped into sections like rows. A field has its label above or beside it.
  The error replaces the hint under the control and stays until the value changes.
- One primary button, 「保存…」, at the end of the form (`FormFooter`): full width in a column under
  640 px, right-aligned in a wider one. It is disabled until something changed. There is no Cancel button: back is cancel, and
  back asks first when there are unsaved changes.
- Saving returns to the previous page; a failed save stays on the form with the draft and the error.

## Shared field and action contracts

- Put the label, required mark, description and error in `Field`. Use `inline` for aligned
  settings rows and the stacked layout for longer fields. Both use `InputFrame` for sizing
  and keyboard focus. Keep page code responsible for values, validation and persistence.
- Use `SelectField` for a single choice and `MultiSelectField` for multiple codes. A short
  inline value keeps its arrow next to the text. A framed picker owns its entire frame.
  The popup starts at the control edge and accommodates its width where space permits.
  Long options can wrap. Disable or dismiss the picker without leaving an invisible open menu.
- Use `ListRow` with `trailing` for readouts and `endAction` for an independent button.
  Hover, press and selection belong to the whole row. Clicking a readout selects the row.
  A refresh click must leave selection intact. Test right-click on the readout as well.
- Verify an empty account, saved data and a populated report. Include unavailable permissions,
  returning from system settings, a failed save and a retry. Exercise keyboard and touch.
  Keep a failed request visible at the point where the user can recover.

References include the [CC Switch field wrapper](https://github.com/farion1231/cc-switch/blob/v4.0.59/src/components/ui/form.tsx)
and [select trigger](https://github.com/farion1231/cc-switch/blob/v4.0.59/src/components/ui/select.tsx),
[Radix checkbox menu items](https://www.radix-ui.com/primitives/docs/components/dropdown-menu),
[Floating UI sizing](https://floating-ui.com/docs/size) and
[MUI list secondary actions](https://mui.com/material-ui/react-list/).

## Confirmations

Destructive or hard-to-undo actions open the shared confirmation dialog: a small centred dialog on a
desktop and a bottom sheet on a phone (never a full page), titled with a question that names the
object (「删除「周报」？」), the consequence in one sentence, and a solid danger button named after the
action (「删除」, 「解散」). Never an inline card that pushes the page around. See design-system.md §五.

## Layout by width

| Width          | 「我」                                                     | Chat settings                            |
| -------------- | ---------------------------------------------------------- | ---------------------------------------- |
| wide desktop   | directory on the left, one page on the right               | right-hand drawer over the chat          |
| narrow desktop | directory, then pages pushed over it                       | right-hand drawer; pages stack inside it |
| phone          | directory, then pages pushed over it, edge swipe goes back | full-width pages over the chat           |
