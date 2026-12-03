import { AU_LIST, AU_NAMES } from '../core/au';

export function aboutHtml(): string {
  return `
<h1>FaceAffect-Med</h1>
<p>Ứng dụng hỗ trợ bác sĩ theo dõi biểu cảm khuôn mặt bệnh nhân: cảm xúc, các kiểu cười, các kiểu mếu, đau (PSPI), bất đối xứng mặt và giảm biểu cảm. Xây dựng theo bản SRS của dự án, phiên bản ${__APP_VERSION__}.</p>
<p><b>Kết quả chỉ mang tính hỗ trợ, không thay thế đánh giá lâm sàng.</b> Biểu cảm quan sát được không đồng nghĩa với trạng thái cảm xúc bên trong.</p>

<h2>Model sử dụng (có sẵn, không huấn luyện thêm)</h2>
<ul>
<li><b>MediaPipe Face Landmarker</b> (Google, Apache-2.0): 478 điểm mốc 3D, 52 blendshape, ma trận tư thế đầu. Tải trực tiếp từ máy chủ Google khi chạy.</li>
<li><b>HSEmotion / EmotiEffLib</b> (A. Savchenko, Apache-2.0): EfficientNet-B0 hoặc MobileFaceNet huấn luyện trên AffectNet, xuất 8 cảm xúc + valence/arousal. Trọng số ONNX gốc, đóng gói kèm ứng dụng.</li>
</ul>
<p>Dự án không huấn luyện, tinh chỉnh hay huấn luyện thêm model nào. Kiểu cười/mếu được suy ra bằng luật FACS cố định và logic thời gian; chỉ các ngưỡng trong mục <i>Cấu hình</i> có thể hiệu chỉnh.</p>

<h2>Quy trình xử lý</h2>
<ol>
<li>Camera/video/ảnh → MediaPipe Face Landmarker (chọn mặt bệnh nhân, theo dõi qua các khung).</li>
<li>Kiểm tra chất lượng: độ sáng, độ nét, góc đầu, kích thước mặt → khung kém bị loại.</li>
<li>Hiệu chuẩn 10 giây mặt trung tính → trừ baseline cá nhân.</li>
<li>Blendshape → ${AU_LIST.length} Action Unit; HSEmotion trên ảnh mặt đã cắt (khoảng 6–7 lần/giây).</li>
<li>Luật FACS + hợp nhất trọng số cố định → điểm 6 kiểu cười, 6 kiểu mếu.</li>
<li>Lọc One-Euro, ngưỡng kép, thời lượng tối thiểu, chặn khi đang nói/ngáp → sự kiện có onset/apex/offset.</li>
<li>PSPI, bất đối xứng, NFCS, hypomimia, cảnh báo → lưu phiên (IndexedDB), báo cáo, xuất dữ liệu.</li>
</ol>

<h2>Kiểu cười</h2>
<table class="table"><tr><th>Kiểu</th><th>FACS</th><th>Dấu hiệu chính</th></tr>
<tr><td>Cười thật (Duchenne)</td><td>AU6 + AU12</td><td>mouthSmile ≥ 0,5 và cheekSquint ≥ 0,3, hai bên</td></tr>
<tr><td>Cười xã giao</td><td>AU12 không AU6</td><td>cheekSquint &lt; 0,15</td></tr>
<tr><td>Cười gượng / khổ</td><td>AU12 + AU14/AU15/AU17 (± AU4)</td><td>kèm kéo khóe môi xuống, nhăn cằm hoặc cau mày</td></tr>
<tr><td>Cười khẩy</td><td>AU12/AU14 một bên</td><td>chênh lệch trái–phải ≥ 0,3</td></tr>
<tr><td>Cười ngượng</td><td>AU12 + AU24, cúi đầu</td><td>mím môi, cúi đầu hoặc nhìn xuống</td></tr>
<tr><td>Cười lớn</td><td>AU6 + AU12 + AU25/26</td><td>Duchenne + jawOpen ≥ 0,35</td></tr></table>

<h2>Kiểu mếu</h2>
<table class="table"><tr><th>Kiểu</th><th>FACS</th></tr>
<tr><td>Mếu sắp khóc</td><td>AU1 + AU4 + AU15 + AU17 (± AU20)</td></tr>
<tr><td>Mếu buồn</td><td>AU1 + AU4 + AU15</td></tr>
<tr><td>Mếu nén khóc</td><td>AU17 + AU24 + AU1/AU4</td></tr>
<tr><td>Mếu đau</td><td>AU4 + AU6/7 + AU9/10 + AU43</td></tr>
<tr><td>Mếu bĩu môi</td><td>AU15 + AU17 + AU18/22</td></tr>
<tr><td>Mếu khó chịu</td><td>AU9 + AU10 + AU15</td></tr></table>

<h2>Action Unit được ước lượng</h2>
<p>${AU_LIST.map((a) => `AU${a} ${AU_NAMES[a]}`).join(' · ')}</p>

<h2>Quyền riêng tư</h2>
<p>Mọi xử lý chạy trong trình duyệt. Ứng dụng không gửi hình ảnh đi đâu và không lưu video. Chỉ các chỉ số số (AU, cảm xúc, sự kiện) được lưu cục bộ trong trình duyệt. Có thể xóa phiên khi bệnh nhân rút đồng ý.</p>

<h2>Giới hạn của bản này</h2>
<ul>
<li>AU được xấp xỉ từ blendshape MediaPipe, chưa dùng model AU chuyên dụng (LibreFace/OpenFace) vì các model này chưa có bản chạy trong trình duyệt.</li>
<li>Ngưỡng luật là giá trị khởi đầu, cần hiệu chỉnh và kiểm định trên dữ liệu lâm sàng có nhãn chuyên gia FACS.</li>
<li>Chưa có máy chủ, đăng nhập SSO và tích hợp EMR trực tiếp; dữ liệu FHIR xuất ra dạng tệp.</li>
</ul>`;
}
