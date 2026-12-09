// One date style across screens: "Jan 15, 2027" and "Jan 15, 2027, 9:30 AM".
export const fmtDate = (s: string) =>
    new Date(s).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
    });

export const fmtDateTime = (s: string) =>
    new Date(s).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
    });
