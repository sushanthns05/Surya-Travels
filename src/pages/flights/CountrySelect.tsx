import { useMemo } from "react";
import { SelectInput } from "@/components/common/ui";
import { getLang } from "@/i18n";

/** Two-letter country codes a passport can carry. Names come from the browser, in the reader's language. */
const CODES = "AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KP KR KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG MK NO OM PK PW PS PA PG PY PE PH PL PT QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW".split(" ");

export function CountrySelect({ label, value, onChange, error }: { label: string; value: string; onChange: (code: string) => void; error?: string }) {
  const lang = getLang();
  const options = useMemo(() => {
    const names = new Intl.DisplayNames([`${lang}-IN`, "en"], { type: "region" });
    return CODES.map((code) => ({ value: code, label: names.of(code) ?? code })).sort((a, b) => (a.value === "IN" ? -1 : b.value === "IN" ? 1 : a.label.localeCompare(b.label)));
  }, [lang]);
  return <SelectInput label={label} required value={value} error={error} options={value ? options : [{ value: "", label: "—" }, ...options]} onChange={(e) => onChange(e.target.value)} />;
}
