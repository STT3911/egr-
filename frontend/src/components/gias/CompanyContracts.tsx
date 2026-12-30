import { useQuery } from "@tanstack/react-query";
import { getCompanyContracts, type CompanyGiasContract } from "@/lib/api";
import { ContractPanel, GiasContractsSection, pageSize, useContractList } from "./GiasContractsSection";

export function useCompanyContracts(unp: number | undefined, enabled: boolean, role?: CompanyGiasContract["role"], q = "", offset = 0) {
  return useQuery({
    queryKey: ["company-contracts", unp, role, q, offset],
    queryFn: ({ signal }) => getCompanyContracts(unp!, { role, q, offset, limit: pageSize }, signal),
    enabled: enabled && !!unp,
    staleTime: 60_000,
    retry: false,
  });
}

export function CompanyContracts({ companyUnp, initial, preview }: {
  companyUnp: number;
  initial: ReturnType<typeof useCompanyContracts>;
  preview: CompanyGiasContract[];
}) {
  const controls = useContractList(initial.isPending);
  const { expanded, role, query, offset, waiting } = controls;
  const summary = initial.data;
  const page = useCompanyContracts(companyUnp, expanded && !!summary && !waiting, role, query, offset);

  if (!summary && initial.isError) {
    return <div ref={controls.card} className="space-y-2 text-sm">
      <p role="alert">Сводка ГИАС недоступна. Ниже только данные из карточки компании.{" "}
        <button type="button" className="text-primary underline" onClick={() => void initial.refetch()}>Повторить</button>
      </p>
      {!!preview.length && <GiasContractsSection contracts={preview} companyUnp={companyUnp} />}
    </div>;
  }

  return <ContractPanel controls={controls} companyUnp={companyUnp} summary={summary}
    page={page.data} retry={page.isError ? () => void page.refetch() : undefined} />;
}
