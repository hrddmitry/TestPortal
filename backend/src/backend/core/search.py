from sqlalchemy import func

RUSSIAN_UPPER = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ"


def matches_text(column, term: str):
    # В локали C PostgreSQL изменяет регистр только для ASCII.
    return func.lower(func.translate(column, RUSSIAN_UPPER, RUSSIAN_UPPER.lower())).contains(
        term.lower(), autoescape=True,
    )


def search_words(statement, column, query: str):
    for word in query.split():
        statement = statement.where(matches_text(column, word))
    return statement
