export function buildAskPrompt(input: {
  title: string;
  amountLabel: string;
  categoryLabel: string;
  methodLabel: string;
  remainingLabel: string;
  capLabel: string;
  spentLabel: string;
  note: string;
}): string {
  const title = input.title.trim() || "未填項目";
  const note = input.note.trim() || "無";
  return [
    "請胖子幫忙把關，轉 Doris。",
    "",
    `項目：${title}`,
    `金額：${input.amountLabel}`,
    `類別：${input.categoryLabel}`,
    `付款工具：${input.methodLabel}`,
    `本月剩餘生活費試算：${input.remainingLabel}`,
    `（上限 ${input.capLabel}，已用 ${input.spentLabel}，這筆 ${input.amountLabel}）`,
    `備註：${note}`,
    "",
    "請 Doris 給綠燈、黃燈或紅燈。",
  ].join("\n");
}
