import useHttp from "../../../hooks/useHttp";
import { useApiClient } from "../../../hooks/useApiClient";
const contentType =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export function useChecklistExcelMutations() {
  const http = useHttp();
  const { useMutation } = useApiClient();
  const upload = useMutation<
    { key: string; url: string },
    { filename: string }
  >("post", "/documents/checklist/import/presigned-url");
  const importRequest = useMutation<
    { setId: string },
    { checkListFileKey: string }
  >("post", "");
  // Export is requested only on a button click.
  async function exportChecklist(setId: string) {
    const response = await http.getOnce<{
      success: true;
      data: { url: string; fileName: string };
    }>("/checklist-sets/" + setId + "/export");
    return response.data.data;
  }
  async function uploadExcel(file: File) {
    const data = await upload.mutateAsync({ filename: file.name });
    const response = await fetch(data.url, {
      method: "PUT",
      body: file,
      headers: { "Content-Type": contentType },
    });
    if (!response.ok) {
      throw new Error("Excel upload failed: " + response.status);
    }
    return data.key;
  }
  async function importChecklist(setId: string, file: File) {
    const key = await uploadExcel(file);
    return importRequest.mutateAsync(
      { checkListFileKey: key },
      "/checklist-sets/" + setId + "/import"
    );
  }
  const createRequest = useMutation<
    { setId: string },
    {
      name: string;
      description: string;
      filename: string;
      checkListFileKey: string;
    }
  >("post", "/checklist-sets/import");
  async function createChecklistFromExcel(
    name: string,
    description: string,
    file: File
  ) {
    const checkListFileKey = await uploadExcel(file);
    return createRequest.mutateAsync({
      name,
      description,
      filename: file.name,
      checkListFileKey,
    });
  }
  return { importChecklist, exportChecklist, createChecklistFromExcel };
}
