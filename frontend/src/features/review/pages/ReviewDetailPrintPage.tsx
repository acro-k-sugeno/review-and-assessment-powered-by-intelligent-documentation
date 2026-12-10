import { useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useReactToPrint } from "react-to-print";
import { useReviewJobDetail } from "../hooks/useReviewJobQueries";
import { useReviewPrintResults } from "../hooks/useReviewPrintQueries";
import { orderReviewResultsForPrint } from "../utils/printResults";
import ReviewResultItem from "../components/ReviewResultItem";
import { DetailSkeleton } from "../../../components/Skeleton";
import { ErrorAlert } from "../../../components/ErrorAlert";
import Button from "../../../components/Button";

export default function ReviewDetailPrintPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const {
    job,
    isLoading: jobLoading,
    error: jobError,
    refetch: refetchJob,
  } = useReviewJobDetail(id ?? null);
  const {
    data: items,
    isLoading: itemsLoading,
    error: itemsError,
    refetch: refetchItems,
  } = useReviewPrintResults(id ?? null);
  const printRef = useRef<HTMLDivElement>(null);
  const printed = useRef(false);
  const handlePrint = useReactToPrint({
    contentRef: printRef,
    documentTitle: job?.name ?? "review-results",
    onAfterPrint: () => window.close(),
  });
  const ready =
    !!job &&
    items !== null &&
    !jobLoading &&
    !itemsLoading &&
    !jobError &&
    !itemsError;
  useEffect(() => {
    if (ready && !printed.current) {
      printed.current = true;
      handlePrint();
    }
  }, [ready, handlePrint]);

  if (jobLoading || itemsLoading) {return <DetailSkeleton lines={8} />;}
  if (jobError || itemsError || !job || items === null) {
    return (
      <div className="p-8">
        <ErrorAlert
          error={jobError ?? itemsError ?? t("review.jobNotFound")}
          title={t("review.loadError")}
          message={t("review.loadErrorMessage")}
          retry={() => {
            refetchJob();
            refetchItems();
          }}
        />
        <Button to={"/review/" + id}>{t("common.back")}</Button>
      </div>
    );
  }
  const filenames = [...new Set(job.documents.map((doc) => doc.filename))];
  return (
    <div className="bg-white p-8">
      <div className="mb-4 flex gap-3 print:hidden">
        <Button onClick={() => handlePrint()}>{t("review.print")}</Button>
        <Button to={"/review/" + id} variant="secondary">
          {t("common.back")}
        </Button>
      </div>
      <div ref={printRef} className="review-print-content bg-white text-black">
        <header className="mb-6">
          <h1 className="text-2xl font-bold">{job.name}</h1>
          <p>
            {t("review.applicationId")}: {job.id}
          </p>
          <p>{t("review.documents")}:</p>
          <ul>
            {filenames.length ? (
              filenames.map((name) => (
                <li key={name} className="break-all">
                  {name}
                </li>
              ))
            ) : (
              <li>{t("review.noDocuments")}</li>
            )}
          </ul>
          <p>
            {t("review.checklist")}: {job.checkList.name}
          </p>
          <p>
            {t("review.status")}: {t("status." + job.status)}
          </p>
          <p>
            {t("review.createdAt")}: {new Date(job.createdAt).toLocaleString()}
          </p>
          {job.completedAt && (
            <p>
              {t("review.completedAt")}:{" "}
              {new Date(job.completedAt).toLocaleString()}
            </p>
          )}
        </header>
        {job.hasError && job.errorDetail && (
          <ErrorAlert
            error={job.errorDetail}
            title={t("common.processingError")}
            message={job.errorDetail}
          />
        )}
        <h2 className="mb-4 text-xl font-medium">{t("review.results")}</h2>
        <div className="space-y-4">
          {items.length ? (
            orderReviewResultsForPrint(items).map(({ item, level }) => (
              <div
                key={item.id}
                style={{ marginLeft: Math.min(level, 6) * 12 }}>
                <ReviewResultItem
                  result={item}
                  hasChildren={item.hasChildren}
                  isExpanded={true}
                  onToggleExpand={() => {}}
                  confidenceThreshold={0}
                  documents={job.documents}
                  printMode
                />
              </div>
            ))
          ) : (
            <p>{t("review.noResults")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
