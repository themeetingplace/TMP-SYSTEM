(() => {
    const notice = `
        <div class="privacy-notice-text" lang="zh-Hant-TW">
            <p>聚空間租賃管理顧問有限公司（以下稱「本公司」）為辦理租賃、轉租及租賃住宅管理相關服務，依個人資料保護相關法令，就您的個人資料蒐集、處理及利用事項說明如下：</p>

            <h3>一、蒐集目的</h3>
            <p>本公司蒐集您的個人資料，主要使用於：</p>
            <ol>
                <li>租客身分確認及資料核對。</li>
                <li>租賃、轉租契約之建立、履行及管理。</li>
                <li>入住、退租、租金、押金、修繕及日常租務管理。</li>
                <li>租賃住宅服務業依法應辦理之資訊提供、轉租案件申報登錄及其他主管機關要求之申報或查核。</li>
                <li>客戶聯繫、LINE 系統通知及租務服務。</li>
                <li>會計、稅務、法律義務及爭議處理。</li>
                <li>資訊安全、系統維護、稽核及必要之紀錄保存。</li>
            </ol>
            <p>本公司不會將您的個人資料使用於與上述目的無關之用途，除法律另有規定或另行取得您的合法同意外。</p>

            <h3>二、蒐集的個人資料</h3>
            <p>依實際租賃及管理需要，本公司可能蒐集：</p>
            <p>姓名、出生年月日、國籍、身分證統一編號、居留證號碼、護照號碼、聯絡電話、電子郵件、通訊地址、LINE 帳號識別資訊、租賃資料、入住及退租資料、租金及付款紀錄，以及為身分確認所提供之身分證、居留證或護照影像。</p>
            <p>本公司僅於完成租賃服務及依法申報所必要之範圍內蒐集資料。</p>

            <h3>三、證件影像使用說明</h3>
            <p>您所上傳之身分證、居留證或護照影像，僅供本公司辦理：</p>
            <p>身分確認、租賃或轉租契約管理、法定租賃資料申報、主管機關依法查核及與租賃關係直接相關之必要事項使用。</p>
            <p>證件影像不得作為上述目的以外之行銷、廣告、信用申請、借貸或其他用途。</p>
            <p>本公司將於證件影像加註限定用途之浮水印，並採取必要之存取權限及資訊安全措施。</p>

            <h3>四、個人資料利用期間、地區、對象及方式</h3>
            <p>利用期間以租賃關係存續期間、法令規定之保存期間，以及處理主管機關查核、會計稅務或法律爭議所必要之期間為限。</p>
            <p>利用地區原則上為臺灣地區；如本公司使用之雲端、LINE 或資訊系統服務涉及境外資料處理，則可能於該服務實際處理所在地進行必要之資訊處理。</p>
            <p>資料利用對象包括本公司依法授權且具有業務需要之人員、依法有權受理租賃資訊之政府機關，以及本公司因履行租賃管理所必要而委託之資訊系統、雲端、會計、法律或其他服務提供者。</p>
            <p>受託服務提供者僅得於本公司委託及必要範圍內處理相關資料。</p>

            <h3>五、您的個人資料權利</h3>
            <p>您得依法向本公司請求：</p>
            <p>查詢或閱覽您的個人資料、取得複製本、補充或更正資料、停止蒐集處理或利用，以及在符合法令規定的情況下請求刪除個人資料。</p>
            <p>如有上述需求，可透過聚空間 LINE 官方帳號與本公司聯繫。</p>
            <p>但如相關資料因法令、租賃契約履行、主管機關查核或法律爭議等原因仍有保存必要，本公司得依法於必要期間內繼續保存。</p>

            <h3>六、不提供資料之影響</h3>
            <p>部分資料屬於辦理身分確認、簽訂或履行租賃契約及依法申報所必要。</p>
            <p>如您選擇不提供必要資料，本公司可能無法完成身分確認、租賃或轉租契約建立、入住程序或法令要求之申報作業。</p>
            <p>非屬上述必要範圍之選填資料，您可自行決定是否提供。</p>

        </div>`;

    const confirmations = [
        ['privacyNoticeRead', '個人資料告知確認', '我已閱讀並了解個資告知事項。', 'Privacy notice', 'I have read and understood the privacy notice.'],
        ['idUseAcknowledged', '身分證件上傳及用途確認', '我了解上傳證件的用途。', 'Use of ID documents', 'I understand how my identification document will be used.'],
        ['reportingAcknowledged', '政府申報及查核告知確認', '我了解必要資料可能依法供政府申報與查核。', 'Government reporting and checks', 'I understand that necessary information may be shared for legally required government reporting and checks.'],
        ['informationAccurate', '資料正確性確認', '我確認提供的資料屬於本人且正確。', 'Accuracy of my information', 'I confirm that the information I provided is mine and is accurate.'],
        ['serviceNotificationsAgreed', '電子系統及 LINE 通知確認', '我同意透過 LINE 或所提供的聯絡方式接收租務通知。', 'Electronic and LINE notices', 'I agree to receive tenancy notices on LINE or through the contact details I provided.'],
    ];

    window.RegistrationPrivacy = {
        render(language) {
            const english = language === 'en';
            const checks = confirmations.map(([name, zhTitle, zh, enTitle, en]) => `
                <label class="privacy-check"><input type="checkbox" name="${name}" required><span><strong>${english ? enTitle : zhTitle}</strong><span>${english ? en : zh}</span></span></label>`).join('');
            return `<fieldset class="privacy-confirmations">
                <legend>${english ? 'Personal Data Collection, Processing and Use Notice' : '個人資料蒐集、處理及利用告知事項'}</legend>
                <p id="privacy-instructions">${english ? 'All five confirmations are required.' : '請詳細閱讀以下完整<strong>個資告知</strong>'}</p>
                <details id="privacy-disclosure" class="privacy-disclosure">
                    <summary>${english ? 'Read the full privacy notice (Traditional Chinese)' : '查看完整個資告知'}</summary>
                    ${notice}
                </details>
                <div class="privacy-checks" aria-describedby="privacy-instructions">${checks}</div>
            </fieldset>`;
        },

        collect(form) {
            return {
                version: 'registration-privacy-2026-11-30',
                confirmations: Object.fromEntries(confirmations.map(([name]) => [name, form.elements[name].checked])),
            };
        },
    };
})();
