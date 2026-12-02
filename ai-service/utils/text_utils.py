import re


def clean_text(text):

    if not text:
        return ""

    text = re.sub(
        r"[ \t]+",
        " ",
        text
    )

    text = re.sub(
        r"\n{3,}",
        "\n\n",
        text
    )

    return text.strip()


def split_text(
    text,
    chunk_size=12000
):

    text = clean_text(text)

    if not text:
        return []

    chunks = []

    start = 0

    while start < len(text):

        end = start + chunk_size

        chunk = text[start:end]

        chunks.append(chunk)

        start = end

    return chunks


def _damerau_levenshtein_distance(source, target):
    len_s, len_t = len(source), len(target)
    if source == target:
        return 0
    if len_s == 0:
        return len_t
    if len_t == 0:
        return len_s

    dp = [[0] * (len_t + 1) for _ in range(len_s + 1)]
    for i in range(len_s + 1):
        dp[i][0] = i
    for j in range(len_t + 1):
        dp[0][j] = j

    for i in range(1, len_s + 1):
        for j in range(1, len_t + 1):
            cost = 0 if source[i - 1] == target[j - 1] else 1
            dp[i][j] = min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost,
            )
            if (
                i > 1
                and j > 1
                and source[i - 1] == target[j - 2]
                and source[i - 2] == target[j - 1]
            ):
                dp[i][j] = min(dp[i][j], dp[i - 2][j - 2] + 1)

    return dp[len_s][len_t]


def is_close_answer_match(student_answer: str, accepted_answers: list[str], max_distance: int = 1) -> bool:
    """
    Case-insensitive answer matcher allowing 1-character Damerau-Levenshtein
    typos (insertion, deletion, substitution, or adjacent transposition) for
    answers of length >= 4, and exact match for shorter answers.
    """
    student = " ".join(str(student_answer or "").split()).strip().casefold()
    if not student:
        return False

    for ans in accepted_answers or []:
        target = " ".join(str(ans or "").split()).strip().casefold()
        if not target:
            continue
        if student == target:
            return True
        if len(target) >= 4 and abs(len(student) - len(target)) <= max_distance:
            if _damerau_levenshtein_distance(student, target) <= max_distance:
                return True

    return False