import { afterEach, expect, it, vi } from "vitest";
import { loadCodalReport, codalReplyUrl, parseReport } from "./codal-report";

const url = "https://codal.ir/Reports/Decision.aspx?LetterSerial=abc%3d&rt=2";
function page(end: string, value: number) {
  const cells = [
    { address: "B2", rowSequence: 2, columnSequence: 2, value },
    { address: "A1", rowSequence: 1, columnSequence: 1, value: "شرح" },
    { address: "A2", rowSequence: 2, columnSequence: 1, value: "جمع" },
  ];
  const data = { period: 1, periodEndToDate: end, sheets: [{ tables: [{ cells }] }] };
  return '<span id="ctl00_txbSymbol"><font>ثمسکن</font></span><p id="ctl00_pPriceNote">میلیون ریال</p>\nvar datasource = ' + JSON.stringify(data) + ';\n';
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("keeps the original notification URL and rejects unrelated hosts", () => {
  expect(codalReplyUrl("🔗 " + url)).toBe(url);
  expect(codalReplyUrl(url.replace("codal.ir", "codal.ir.example.org"))).toBeUndefined();
  expect(codalReplyUrl("https://codal.ir/Reports/Decision.aspx")).toBeUndefined();
});
it("reads column-major data including zero and reports missing tables", () => {
  expect(parseReport(page("1405/09/30", 0))).toMatchObject({
    symbol: "ثمسکن", unit: "میلیون ریال", lines: expect.arrayContaining(["A2=جمع | B2=0"]),
  });
  expect(() => parseReport("<html>error</html>")).toThrow("Missing Codal data");
});
it("matches monthly reports across Nowruz and skips mismatched periods", async () => {
  vi.stubEnv("MARKET_OFFLINE", "0");
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(page("1405/01/31", 100)))
    .mockResolvedValueOnce(Response.json({ Letters: ["۱۴۰۴/۱۲/۲۹", "۱۴۰۴/۰۱/۳۱"].map((date, i) => ({
      Title: "گزارش فعالیت ماهانه دوره ۱ ماهه منتهی به " + date, TracingNo: i, Symbol: "ثمسکن", Url: url + i,
    })) }))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/Reports/InterimStatement.aspx?LetterSerial=abc" } }))
    .mockResolvedValueOnce(new Response(page("1404/02/31", 80)))
    .mockResolvedValueOnce(new Response(page("1404/12/29", 90)));
  vi.stubGlobal("fetch", fetchMock);
  const text = (await loadCodalReport(url, "")).context;
  expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ redirect: "manual" }));
  expect(text).toContain("B2=100");
  expect(text).toContain("B2=90");
  expect(text).not.toContain("B2=80");
});
it("explicitly flags unparseable pages", async () => {
  vi.stubEnv("MARKET_OFFLINE", "0");
  vi.stubGlobal("fetch", async () => new Response("<html>error</html>"));
  expect((await loadCodalReport(url, "")).context).toContain("ناموفق");
});


it("reads subpages, keeps PDF and Excel links, and flags an unreadable attachment", async () => {
  vi.stubEnv("MARKET_OFFLINE", "0");
  const pdf = "https://codal.ir/DownloadFile.aspx?hs=abc";
  const excel = "https://excel.codal.ir/service/Excel/GetAll/abc/0";
  const attachments = "https://codal.ir/Reports/Attachment.aspx?LetterSerial=abc";
  const main = page("1405/09/30", 123).replace('"period":1', '"period":3');
  const select = '<select id="ddlTable"><option selected="selected" value="1">اصلی</option><option value="4">پرتفو</option></select>';
  const fetchMock = vi.fn<(input: string) => Promise<Response>>(async (input) => {
    if (input === url) return new Response(select + main);
    if (input.includes("sheetId=4")) return new Response(page("1405/09/30", 456));
    if (input.startsWith("https://search.codal.ir/")) return Response.json({ Letters: [{
      Title: "گزارش", TracingNo: 25, Url: url, PdfUrl: pdf, ExcelUrl: excel, AttachmentUrl: attachments,
    }] });
    if (input === attachments) return new Response('<tr onclick="DownloadFile.aspx?id=xyz"><td><img src="../Images/pdf.gif"/></td><td align="right">دادنامه</td></tr>');
    return new Response("error");
  });
  vi.stubGlobal("fetch", fetchMock);
  const result = await loadCodalReport(url, "ثمسکن");
  expect(result.context).toContain("B2=456");
  expect(result.buttons[0].map((b) => b.url)).toEqual([url, pdf, excel, attachments]);
  expect(result.buttons[1][0].url).toBe("https://codal.ir/Reports/DownloadFile.aspx?id=xyz");
  expect(result.failures).toEqual(expect.arrayContaining(["دادنامه", "نسخه PDF گزارش"]));
});
