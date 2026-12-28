// Texts of the secondary pages. Every key needs all three languages (checked by i18n.test.tsx).
const en = {
}

type Texts = Record<keyof typeof en, string>

const it: Texts = {
}

const de: Texts = {
}

export const pagesTexts = { en, it, de }
