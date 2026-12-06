import type { Locale } from "./locales.ts";
import { DEFAULT_LOCALE } from "./locales.ts";

/** Stable error codes. Clients rely on these; never rename one, only add. */
export const ErrorCode = {
  BAD_REQUEST: "BAD_REQUEST",
  VALIDATION_FAILED: "VALIDATION_FAILED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_READY: "NOT_READY",
  INTERNAL: "INTERNAL",
  // Accounts and sign-in
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  EMAIL_IN_USE: "EMAIL_IN_USE",
  EMAIL_NOT_VERIFIED: "EMAIL_NOT_VERIFIED",
  TOKEN_INVALID: "TOKEN_INVALID",
  PASSWORD_REJECTED: "PASSWORD_REJECTED",
  TWO_STEP_REQUIRED: "TWO_STEP_REQUIRED",
  TWO_STEP_INVALID: "TWO_STEP_INVALID",
  TWO_STEP_SETUP_REQUIRED: "TWO_STEP_SETUP_REQUIRED",
  CSRF_FAILED: "CSRF_FAILED",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  // Companies and teams
  NO_ACTIVE_ORGANIZATION: "NO_ACTIVE_ORGANIZATION",
  ORGANIZATION_SUSPENDED: "ORGANIZATION_SUSPENDED",
  ROLE_NOT_ALLOWED: "ROLE_NOT_ALLOWED",
  LAST_OWNER: "LAST_OWNER",
  INVITE_EMAIL_MISMATCH: "INVITE_EMAIL_MISMATCH",
  ALREADY_MEMBER: "ALREADY_MEMBER",
  STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",
  FEATURE_DISABLED: "FEATURE_DISABLED",
  // CRM
  AADHAAR_NOT_ALLOWED: "AADHAAR_NOT_ALLOWED",
  DUPLICATE_CONTACT: "DUPLICATE_CONTACT",
  CONTACT_MERGED: "CONTACT_MERGED",
  UNIT_NOT_AVAILABLE: "UNIT_NOT_AVAILABLE",
  UNIT_ALREADY_BOOKED: "UNIT_ALREADY_BOOKED",
  PAYMENT_PLAN_INVALID: "PAYMENT_PLAN_INVALID",
  PRICE_LIST_MISSING: "PRICE_LIST_MISSING",
  LEAD_PROTECTED: "LEAD_PROTECTED",
  SITE_KEY_INVALID: "SITE_KEY_INVALID",
  IMPORT_INVALID: "IMPORT_INVALID",
  VERSION_CONFLICT: "VERSION_CONFLICT",
  PURPOSE_MISMATCH: "PURPOSE_MISMATCH",
  TEMPLATE_INVALID: "TEMPLATE_INVALID",
  CONNECTION_EXISTS: "CONNECTION_EXISTS",
  WEBHOOK_SIGNATURE_INVALID: "WEBHOOK_SIGNATURE_INVALID",
  LINK_INVALID: "LINK_INVALID",
  ADVISOR_OFF: "ADVISOR_OFF",
  WIDGET_TOKEN_INVALID: "WIDGET_TOKEN_INVALID",
  ADVISOR_TOKEN_INVALID: "ADVISOR_TOKEN_INVALID",
  UPLOAD_REJECTED: "UPLOAD_REJECTED",
  KNOWLEDGE_FILE_INVALID: "KNOWLEDGE_FILE_INVALID",
  DRAFT_NOT_PENDING: "DRAFT_NOT_PENDING",
  CONSENT_REQUIRED: "CONSENT_REQUIRED",
  CALL_BLOCKED: "CALL_BLOCKED",
  NUMBER_SERIES_MISMATCH: "NUMBER_SERIES_MISMATCH",
  NO_CALLING_NUMBER: "NO_CALLING_NUMBER",
  A2P_NOT_DECLARED: "A2P_NOT_DECLARED",
  VOICE_NOT_CONFIGURED: "VOICE_NOT_CONFIGURED",
  NUMBER_IN_USE: "NUMBER_IN_USE",
  RECORDING_UNAVAILABLE: "RECORDING_UNAVAILABLE",
  CAMPAIGN_NOT_EDITABLE: "CAMPAIGN_NOT_EDITABLE",
  CAMPAIGN_STATE: "CAMPAIGN_STATE",
  APPROVAL_REQUIRED: "APPROVAL_REQUIRED",
  SELF_APPROVAL: "SELF_APPROVAL",
  OUTBOUND_STOPPED: "OUTBOUND_STOPPED",
  CAMPAIGN_INVALID: "CAMPAIGN_INVALID",
  DOCUMENT_TYPE_NOT_ALLOWED: "DOCUMENT_TYPE_NOT_ALLOWED",
  DOCUMENT_NOT_READY: "DOCUMENT_NOT_READY",
  DOCUMENT_BLOCKED: "DOCUMENT_BLOCKED",
  ORIGINAL_NOT_AVAILABLE: "ORIGINAL_NOT_AVAILABLE",
  CHECKLIST_ITEM_PRESENT: "CHECKLIST_ITEM_PRESENT",
  NO_CUSTOMER_ON_DEAL: "NO_CUSTOMER_ON_DEAL",
  DOCUMENT_PASSWORD_WRONG: "DOCUMENT_PASSWORD_WRONG",
  QUOTE_NOT_FOUND: "QUOTE_NOT_FOUND",
  FIELD_ALREADY_REVIEWED: "FIELD_ALREADY_REVIEWED",
  DOWNLOAD_EXPIRED: "DOWNLOAD_EXPIRED",
  EVIDENCE_PACK_INVALID: "EVIDENCE_PACK_INVALID",
  DOCUMENT_TOO_LARGE: "DOCUMENT_TOO_LARGE",
  FIELD_VALUE_INVALID: "FIELD_VALUE_INVALID",
  BROKERAGE_NEEDS_BOOKING: "BROKERAGE_NEEDS_BOOKING",
  NOTE_REQUIRED: "NOTE_REQUIRED",
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export const ERROR_HTTP_STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  NOT_READY: 503,
  INTERNAL: 500,
  INVALID_CREDENTIALS: 401,
  EMAIL_IN_USE: 409,
  EMAIL_NOT_VERIFIED: 403,
  TOKEN_INVALID: 400,
  PASSWORD_REJECTED: 400,
  TWO_STEP_REQUIRED: 401,
  TWO_STEP_INVALID: 401,
  TWO_STEP_SETUP_REQUIRED: 403,
  CSRF_FAILED: 403,
  SESSION_EXPIRED: 401,
  NO_ACTIVE_ORGANIZATION: 409,
  ORGANIZATION_SUSPENDED: 403,
  ROLE_NOT_ALLOWED: 403,
  LAST_OWNER: 409,
  INVITE_EMAIL_MISMATCH: 403,
  ALREADY_MEMBER: 409,
  STORAGE_UNAVAILABLE: 503,
  FEATURE_DISABLED: 404,
  AADHAAR_NOT_ALLOWED: 422,
  DUPLICATE_CONTACT: 409,
  CONTACT_MERGED: 409,
  UNIT_NOT_AVAILABLE: 409,
  UNIT_ALREADY_BOOKED: 409,
  PAYMENT_PLAN_INVALID: 400,
  PRICE_LIST_MISSING: 409,
  LEAD_PROTECTED: 409,
  SITE_KEY_INVALID: 403,
  IMPORT_INVALID: 400,
  VERSION_CONFLICT: 409,
  PURPOSE_MISMATCH: 400,
  TEMPLATE_INVALID: 400,
  CONNECTION_EXISTS: 409,
  WEBHOOK_SIGNATURE_INVALID: 401,
  LINK_INVALID: 400,
  ADVISOR_OFF: 409,
  WIDGET_TOKEN_INVALID: 401,
  ADVISOR_TOKEN_INVALID: 401,
  UPLOAD_REJECTED: 400,
  KNOWLEDGE_FILE_INVALID: 400,
  DRAFT_NOT_PENDING: 409,
  CONSENT_REQUIRED: 400,
  CALL_BLOCKED: 409,
  NUMBER_SERIES_MISMATCH: 409,
  NO_CALLING_NUMBER: 409,
  A2P_NOT_DECLARED: 409,
  VOICE_NOT_CONFIGURED: 503,
  NUMBER_IN_USE: 409,
  RECORDING_UNAVAILABLE: 404,
  CAMPAIGN_NOT_EDITABLE: 409,
  CAMPAIGN_STATE: 409,
  APPROVAL_REQUIRED: 409,
  SELF_APPROVAL: 403,
  OUTBOUND_STOPPED: 409,
  CAMPAIGN_INVALID: 400,
  DOCUMENT_TYPE_NOT_ALLOWED: 415,
  DOCUMENT_NOT_READY: 409,
  DOCUMENT_BLOCKED: 423,
  ORIGINAL_NOT_AVAILABLE: 409,
  CHECKLIST_ITEM_PRESENT: 409,
  NO_CUSTOMER_ON_DEAL: 409,
  DOCUMENT_PASSWORD_WRONG: 400,
  QUOTE_NOT_FOUND: 400,
  FIELD_ALREADY_REVIEWED: 409,
  DOWNLOAD_EXPIRED: 410,
  EVIDENCE_PACK_INVALID: 400,
  DOCUMENT_TOO_LARGE: 413,
  FIELD_VALUE_INVALID: 400,
  BROKERAGE_NEEDS_BOOKING: 409,
  NOTE_REQUIRED: 400,
};

/** The one error shape every API error uses. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: unknown;
  };
}

/** Throw this from application code; the API turns it into the standard error body. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;
  constructor(code: ErrorCode, options: { details?: unknown; cause?: unknown } = {}) {
    super(code, { cause: options.cause });
    this.name = "AppError";
    this.code = code;
    this.details = options.details;
  }
}

type Messages = Record<ErrorCode, string>;

const en: Messages = {
  BAD_REQUEST: "The request could not be understood.",
  VALIDATION_FAILED: "Some of the information sent is not valid.",
  UNAUTHENTICATED: "Please sign in to continue.",
  FORBIDDEN: "You do not have permission to do this.",
  NOT_FOUND: "We could not find what you were looking for.",
  CONFLICT: "This conflicts with existing data.",
  PAYLOAD_TOO_LARGE: "The request is too large.",
  RATE_LIMITED: "Too many requests. Please wait a moment and try again.",
  NOT_READY: "The service is starting up or temporarily unavailable.",
  INTERNAL: "Something went wrong on our side. Please try again.",
  INVALID_CREDENTIALS:
    "Incorrect email or password. After several failed attempts, sign-in is paused for a few minutes.",
  EMAIL_IN_USE:
    "An account with this email already exists. Try logging in or resetting your password.",
  EMAIL_NOT_VERIFIED: "Please verify your email address first.",
  TOKEN_INVALID: "This link is invalid, has expired or has already been used.",
  PASSWORD_REJECTED: "Please choose a stronger password.",
  TWO_STEP_REQUIRED: "Enter the code from your authenticator app to continue.",
  TWO_STEP_INVALID: "That code is not correct. Try again.",
  TWO_STEP_SETUP_REQUIRED: "Set up two-step login to continue.",
  CSRF_FAILED: "Your session could not be confirmed. Refresh the page and try again.",
  SESSION_EXPIRED: "Your session has ended. Please log in again.",
  NO_ACTIVE_ORGANIZATION: "Choose or create a company first.",
  ORGANIZATION_SUSPENDED:
    "This company's account is suspended. Please contact Eigen Estate support.",
  ROLE_NOT_ALLOWED: "You cannot give or change this role.",
  LAST_OWNER: "A company must always have at least one owner.",
  INVITE_EMAIL_MISMATCH: "This invitation was sent to a different email address.",
  ALREADY_MEMBER: "This person is already a member of the company.",
  STORAGE_UNAVAILABLE: "File storage is not available right now. Please try again later.",
  FEATURE_DISABLED: "This feature is not available yet.",
  AADHAAR_NOT_ALLOWED:
    "Aadhaar numbers must not be saved here. Remove the 12-digit number and try again.",
  DUPLICATE_CONTACT: "A contact with this phone number already exists.",
  CONTACT_MERGED: "This contact was merged into another contact.",
  UNIT_NOT_AVAILABLE: "This unit is not available any more.",
  UNIT_ALREADY_BOOKED: "This unit has just been booked by someone else.",
  PAYMENT_PLAN_INVALID:
    "The payment plan is not valid: the percentages must add up to exactly 100.",
  PRICE_LIST_MISSING: "This project has no active price list yet.",
  LEAD_PROTECTED:
    "This customer cannot be registered right now. Please contact the developer's sales team.",
  SITE_KEY_INVALID: "This form is not set up correctly. Please contact the website owner.",
  IMPORT_INVALID: "The file could not be imported. Check the error report.",
  VERSION_CONFLICT: "Someone else changed this in the meantime. Reload and try again.",
  PURPOSE_MISMATCH: "This template is for a different purpose (service or marketing).",
  TEMPLATE_INVALID:
    "The template text is not valid. Check the variables and, for SMS, the DLT registration.",
  CONNECTION_EXISTS: "This channel is already connected. Disconnect the current connection first.",
  WEBHOOK_SIGNATURE_INVALID: "The request signature is not valid.",
  LINK_INVALID: "This link is not valid or has expired.",
  ADVISOR_OFF:
    "The AI assistant is not available right now. Please leave your details and our team will contact you.",
  WIDGET_TOKEN_INVALID: "This chat has expired. Please reload the page to start again.",
  ADVISOR_TOKEN_INVALID: "The advisor service token or conversation token is not valid.",
  UPLOAD_REJECTED: "This file cannot be sent. Please send a JPG, PNG or PDF of up to 5 MB.",
  KNOWLEDGE_FILE_INVALID:
    "Only PDF, DOCX and TXT files of up to 10 MB can be added to the knowledge base.",
  DRAFT_NOT_PENDING: "This draft was already handled by someone else.",
  CONSENT_REQUIRED: "Please accept the chat terms to continue.",
  CALL_BLOCKED: "This call cannot be placed: the contact rules do not allow it right now.",
  NUMBER_SERIES_MISMATCH:
    "This phone number cannot be used for this kind of call. Promotional calls need a 140-series number.",
  NO_CALLING_NUMBER:
    "No active calling number is set up for this kind of call. Add one under Phone numbers.",
  A2P_NOT_DECLARED:
    "This calling number is not marked as declared to your telecom provider for automated (AI) calls.",
  VOICE_NOT_CONFIGURED: "Voice calls are not set up yet (LiveKit is not connected).",
  NUMBER_IN_USE: "This phone number is already in use.",
  RECORDING_UNAVAILABLE:
    "There is no recording for this call (recording was off, the caller objected, or it was deleted after the retention period).",
  CAMPAIGN_NOT_EDITABLE: "This campaign can no longer be changed in its current state.",
  CAMPAIGN_STATE: "This action is not possible in the campaign's current state.",
  APPROVAL_REQUIRED:
    "This campaign needs approval from a second person (and no changes since) before it can start.",
  SELF_APPROVAL:
    "You cannot approve a campaign you built. Ask another person with approval rights.",
  OUTBOUND_STOPPED: "All outbound messages and calls are stopped right now.",
  CAMPAIGN_INVALID: "The campaign settings do not fit together. Check the highlighted fields.",
  DOCUMENT_TYPE_NOT_ALLOWED:
    "This file type is not accepted. Use PDF, JPG, PNG, HEIC, TIFF or DOCX.",
  DOCUMENT_NOT_READY: "This document is not ready yet (it is being checked or read).",
  DOCUMENT_BLOCKED: "This document cannot be opened: the virus check did not pass.",
  ORIGINAL_NOT_AVAILABLE:
    "The unmasked original is not kept. Only the masked copy can be viewed or downloaded.",
  CHECKLIST_ITEM_PRESENT: "This document is already on the deal; there is nothing to ask for.",
  NO_CUSTOMER_ON_DEAL: "This deal has no customer to ask. Add a contact to the deal first.",
  DOCUMENT_PASSWORD_WRONG: "That password did not open the file. Try again.",
  QUOTE_NOT_FOUND: "The value must match words on the page, or add a note explaining the change.",
  FIELD_ALREADY_REVIEWED: "This value was already reviewed.",
  DOWNLOAD_EXPIRED: "This download link has expired. Open the document again for a new link.",
  EVIDENCE_PACK_INVALID: "This evidence pack does not verify: a file or the manifest was changed.",
  DOCUMENT_TOO_LARGE: "This file is too large (50 MB at most).",
  FIELD_VALUE_INVALID:
    "This value does not fit the field (dates as YYYY-MM-DD, amounts in rupees).",
  BROKERAGE_NEEDS_BOOKING: "Brokerage can be set once the deal has an active booking.",
  NOTE_REQUIRED: "Add a short note saying why.",
};

const hi: Messages = {
  BAD_REQUEST: "अनुरोध समझा नहीं जा सका।",
  VALIDATION_FAILED: "भेजी गई कुछ जानकारी मान्य नहीं है।",
  UNAUTHENTICATED: "जारी रखने के लिए कृपया साइन इन करें।",
  FORBIDDEN: "आपको यह करने की अनुमति नहीं है।",
  NOT_FOUND: "आप जो खोज रहे थे वह हमें नहीं मिला।",
  CONFLICT: "यह मौजूदा डेटा से टकराता है।",
  PAYLOAD_TOO_LARGE: "अनुरोध बहुत बड़ा है।",
  RATE_LIMITED: "बहुत अधिक अनुरोध। कृपया थोड़ी देर बाद फिर से प्रयास करें।",
  NOT_READY: "सेवा शुरू हो रही है या अस्थायी रूप से उपलब्ध नहीं है।",
  INTERNAL: "हमारी ओर से कुछ गलत हो गया। कृपया फिर से प्रयास करें।",
  INVALID_CREDENTIALS:
    "ईमेल या पासवर्ड गलत है। कई बार गलत प्रयास के बाद साइन-इन कुछ मिनटों के लिए रोक दिया जाता है।",
  EMAIL_IN_USE: "इस ईमेल से पहले से एक खाता मौजूद है। लॉग इन करें या पासवर्ड रीसेट करें।",
  EMAIL_NOT_VERIFIED: "कृपया पहले अपना ईमेल पता सत्यापित करें।",
  TOKEN_INVALID: "यह लिंक अमान्य है, इसकी समय-सीमा समाप्त हो गई है या इसका उपयोग हो चुका है।",
  PASSWORD_REJECTED: "कृपया एक मज़बूत पासवर्ड चुनें।",
  TWO_STEP_REQUIRED: "जारी रखने के लिए अपने ऑथेंटिकेटर ऐप का कोड दर्ज करें।",
  TWO_STEP_INVALID: "यह कोड सही नहीं है। फिर से प्रयास करें।",
  TWO_STEP_SETUP_REQUIRED: "जारी रखने के लिए दो-चरणीय लॉगिन सेट करें।",
  CSRF_FAILED: "आपके सत्र की पुष्टि नहीं हो सकी। पेज रीफ़्रेश करके फिर से प्रयास करें।",
  SESSION_EXPIRED: "आपका सत्र समाप्त हो गया है। कृपया फिर से लॉग इन करें।",
  NO_ACTIVE_ORGANIZATION: "पहले कोई कंपनी चुनें या बनाएँ।",
  ORGANIZATION_SUSPENDED: "इस कंपनी का खाता निलंबित है। कृपया Eigen Estate सहायता से संपर्क करें।",
  ROLE_NOT_ALLOWED: "आप यह भूमिका नहीं दे सकते या बदल नहीं सकते।",
  LAST_OWNER: "कंपनी में हमेशा कम से कम एक मालिक होना चाहिए।",
  INVITE_EMAIL_MISMATCH: "यह आमंत्रण किसी दूसरे ईमेल पते पर भेजा गया था।",
  ALREADY_MEMBER: "यह व्यक्ति पहले से कंपनी का सदस्य है।",
  STORAGE_UNAVAILABLE: "फ़ाइल स्टोरेज अभी उपलब्ध नहीं है। कृपया बाद में फिर से प्रयास करें।",
  FEATURE_DISABLED: "यह सुविधा अभी उपलब्ध नहीं है।",
  AADHAAR_NOT_ALLOWED: "यहाँ आधार नंबर सहेजना मना है। 12 अंकों का नंबर हटाकर फिर से प्रयास करें।",
  DUPLICATE_CONTACT: "इस फ़ोन नंबर वाला संपर्क पहले से मौजूद है।",
  CONTACT_MERGED: "इस संपर्क को किसी दूसरे संपर्क में मिला दिया गया है।",
  UNIT_NOT_AVAILABLE: "यह यूनिट अब उपलब्ध नहीं है।",
  UNIT_ALREADY_BOOKED: "यह यूनिट अभी किसी और ने बुक कर ली है।",
  PAYMENT_PLAN_INVALID: "भुगतान योजना मान्य नहीं है: प्रतिशत का जोड़ ठीक 100 होना चाहिए।",
  PRICE_LIST_MISSING: "इस प्रोजेक्ट की अभी कोई सक्रिय मूल्य सूची नहीं है।",
  LEAD_PROTECTED: "इस ग्राहक को अभी पंजीकृत नहीं किया जा सकता। कृपया डेवलपर की बिक्री टीम से संपर्क करें।",
  SITE_KEY_INVALID: "यह फ़ॉर्म सही तरह से सेट नहीं है। कृपया वेबसाइट के मालिक से संपर्क करें।",
  IMPORT_INVALID: "फ़ाइल आयात नहीं हो सकी। त्रुटि रिपोर्ट देखें।",
  VERSION_CONFLICT: "इस बीच किसी और ने इसे बदल दिया। रीलोड करके फिर से प्रयास करें।",
  PURPOSE_MISMATCH: "यह टेम्पलेट किसी दूसरे उद्देश्य (सेवा या मार्केटिंग) के लिए है।",
  TEMPLATE_INVALID: "टेम्पलेट का टेक्स्ट मान्य नहीं है। वेरिएबल और SMS के लिए DLT पंजीकरण जाँचें।",
  CONNECTION_EXISTS: "यह चैनल पहले से जुड़ा है। पहले मौजूदा कनेक्शन हटाएँ।",
  WEBHOOK_SIGNATURE_INVALID: "अनुरोध का हस्ताक्षर मान्य नहीं है।",
  LINK_INVALID: "यह लिंक मान्य नहीं है या इसकी समय-सीमा समाप्त हो गई है।",
  ADVISOR_OFF: "एआई सहायक अभी उपलब्ध नहीं है। कृपया अपना विवरण छोड़ें, हमारी टीम आपसे संपर्क करेगी।",
  WIDGET_TOKEN_INVALID: "यह चैट समाप्त हो गई है। फिर से शुरू करने के लिए पेज रीलोड करें।",
  ADVISOR_TOKEN_INVALID: "सलाहकार सेवा टोकन या बातचीत टोकन मान्य नहीं है।",
  UPLOAD_REJECTED: "यह फ़ाइल नहीं भेजी जा सकती। कृपया 5 MB तक की JPG, PNG या PDF भेजें।",
  KNOWLEDGE_FILE_INVALID: "नॉलेज बेस में केवल 10 MB तक की PDF, DOCX और TXT फ़ाइलें जोड़ी जा सकती हैं।",
  DRAFT_NOT_PENDING: "यह ड्राफ़्ट पहले ही किसी और ने संभाल लिया है।",
  CONSENT_REQUIRED: "जारी रखने के लिए कृपया चैट की शर्तें स्वीकार करें।",
  CALL_BLOCKED: "यह कॉल नहीं की जा सकती: संपर्क नियम अभी इसकी अनुमति नहीं देते।",
  NUMBER_SERIES_MISMATCH:
    "इस फ़ोन नंबर से इस तरह की कॉल नहीं की जा सकती। प्रचार कॉल के लिए 140-सीरीज़ नंबर चाहिए।",
  NO_CALLING_NUMBER: "इस तरह की कॉल के लिए कोई सक्रिय कॉलिंग नंबर नहीं है। फ़ोन नंबर में एक जोड़ें।",
  A2P_NOT_DECLARED:
    "यह कॉलिंग नंबर आपके टेलीकॉम प्रदाता को स्वचालित (AI) कॉल के लिए घोषित के रूप में चिह्नित नहीं है।",
  VOICE_NOT_CONFIGURED: "वॉइस कॉल अभी सेट नहीं हैं (LiveKit जुड़ा नहीं है)।",
  NUMBER_IN_USE: "यह फ़ोन नंबर पहले से उपयोग में है।",
  RECORDING_UNAVAILABLE:
    "इस कॉल की कोई रिकॉर्डिंग नहीं है (रिकॉर्डिंग बंद थी, कॉल करने वाले ने मना किया, या अवधि पूरी होने पर हटा दी गई)।",
  CAMPAIGN_NOT_EDITABLE: "इस स्थिति में यह अभियान अब बदला नहीं जा सकता।",
  CAMPAIGN_STATE: "अभियान की मौजूदा स्थिति में यह काम संभव नहीं है।",
  APPROVAL_REQUIRED:
    "अभियान शुरू करने से पहले किसी दूसरे व्यक्ति की मंज़ूरी ज़रूरी है (और उसके बाद कोई बदलाव नहीं)।",
  SELF_APPROVAL: "आप अपना बनाया अभियान खुद मंज़ूर नहीं कर सकते। मंज़ूरी के अधिकार वाले किसी दूसरे व्यक्ति से कहें।",
  OUTBOUND_STOPPED: "अभी सभी बाहर जाने वाले संदेश और कॉल रोके गए हैं।",
  CAMPAIGN_INVALID: "अभियान की सेटिंग आपस में मेल नहीं खातीं। चिह्नित फ़ील्ड जाँचें।",
  DOCUMENT_TYPE_NOT_ALLOWED:
    "यह फ़ाइल प्रकार स्वीकार नहीं है। PDF, JPG, PNG, HEIC, TIFF या DOCX का उपयोग करें।",
  DOCUMENT_NOT_READY: "यह दस्तावेज़ अभी तैयार नहीं है (इसकी जाँच या पढ़ाई चल रही है)।",
  DOCUMENT_BLOCKED: "यह दस्तावेज़ नहीं खोला जा सकता: वायरस जाँच पास नहीं हुई।",
  ORIGINAL_NOT_AVAILABLE:
    "बिना छिपाई गई मूल फ़ाइल रखी नहीं जाती। केवल छिपाई गई प्रति ही देखी या डाउनलोड की जा सकती है।",
  CHECKLIST_ITEM_PRESENT: "यह दस्तावेज़ डील में पहले से है; माँगने की ज़रूरत नहीं।",
  NO_CUSTOMER_ON_DEAL: "इस डील में कोई ग्राहक नहीं है। पहले डील में संपर्क जोड़ें।",
  DOCUMENT_PASSWORD_WRONG: "इस पासवर्ड से फ़ाइल नहीं खुली। फिर से कोशिश करें।",
  QUOTE_NOT_FOUND: "मान पेज पर लिखे शब्दों से मेल खाना चाहिए, या बदलाव समझाने वाला नोट जोड़ें।",
  FIELD_ALREADY_REVIEWED: "इस मान की समीक्षा पहले ही हो चुकी है।",
  DOWNLOAD_EXPIRED: "यह डाउनलोड लिंक समाप्त हो गया है। नया लिंक पाने के लिए दस्तावेज़ फिर से खोलें।",
  EVIDENCE_PACK_INVALID: "यह साक्ष्य पैक सत्यापित नहीं होता: कोई फ़ाइल या सूची बदली गई है।",
  DOCUMENT_TOO_LARGE: "यह फ़ाइल बहुत बड़ी है (अधिकतम 50 MB)।",
  FIELD_VALUE_INVALID: "यह मान इस फ़ील्ड में सही नहीं है (तारीख YYYY-MM-DD, राशि रुपये में)।",
  BROKERAGE_NEEDS_BOOKING: "डील की सक्रिय बुकिंग होने पर ही ब्रोकरेज तय की जा सकती है।",
  NOTE_REQUIRED: "कारण बताने वाला छोटा नोट जोड़ें।",
};

/**
 * API error messages per language. Languages not listed here (or codes missing
 * from a language) fall back to English.
 */
const ERROR_MESSAGES: Partial<Record<Locale, Partial<Messages>>> = { en, hi };

export function errorMessage(code: ErrorCode, locale: Locale): string {
  return ERROR_MESSAGES[locale]?.[code] ?? ERROR_MESSAGES[DEFAULT_LOCALE]?.[code] ?? en[code];
}
