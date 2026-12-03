# FaceAffect-Med

Ứng dụng web phân tích biểu cảm khuôn mặt bệnh nhân, phục vụ công tác y sinh: nhận diện cảm xúc, **6 kiểu cười**, **6 kiểu mếu**, điểm đau **PSPI**, bất đối xứng mặt, giảm biểu cảm (hypomimia) và **NFCS** cho trẻ sơ sinh.

> Kết quả chỉ mang tính hỗ trợ, không thay thế đánh giá lâm sàng.

## Nguyên tắc: chỉ dùng model có sẵn

Dự án **không huấn luyện, tinh chỉnh hay huấn luyện thêm** bất kỳ model nào.

| Thành phần | Model | Giấy phép | Cách dùng |
| --- | --- | --- | --- |
| Điểm mốc + blendshape | [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) (478 điểm, 52 blendshape, tư thế đầu) | Apache-2.0 | Tải từ máy chủ Google khi chạy |
| Cảm xúc + valence/arousal | [HSEmotion / EmotiEffLib](https://github.com/sb-ai-lab/EmotiEffLib) `enet_b0_8_va_mtl`, `mbf_va_mtl` (AffectNet, 8 lớp) | Apache-2.0 | ONNX gốc trong `public/models`, chạy bằng ONNX Runtime Web |

Kiểu cười / kiểu mếu được suy ra bằng **luật FACS cố định + logic thời gian** (lọc One-Euro, ngưỡng kép, thời lượng tối thiểu, chặn khi nói/ngáp). Chỉ các **ngưỡng cấu hình** (`src/core/config.ts`, hoặc tab *Cấu hình* trong ứng dụng) được hiệu chỉnh trên dữ liệu lâm sàng.

## Tính năng

- Nguồn: camera trực tiếp, video tải lên, ảnh, hoặc **Demo** (dữ liệu tổng hợp, không cần camera).
- Kiểm tra chất lượng khung hình (sáng, nét, góc đầu, kích thước mặt), hiệu chuẩn baseline 10 s.
- 8 cảm xúc, valence/arousal, 20 Action Unit xấp xỉ từ blendshape.
- Kiểu cười: Duchenne, xã giao, gượng/khổ, khẩy, ngượng, cười lớn.
- Kiểu mếu: sắp khóc, buồn, nén khóc, đau, bĩu môi, khó chịu.
- PSPI = AU4 + max(AU6, AU7) + max(AU9, AU10) + AU43; cảnh báo đau, cảnh báo sắp khóc, mất khuôn mặt, nghi PBA.
- Bài kiểm tra liệt mặt 5 động tác → bất đối xứng theo vùng, ước lượng House-Brackmann (tham khảo).
- Bài kiểm tra cười theo yêu cầu (biên độ, đối xứng, thời gian đạt đỉnh).
- Chế độ sơ sinh: NFCS rút gọn (8/9 tiêu chí đo được).
- Hồ sơ phiên (IndexedDB, không lưu video), xem lại dòng thời gian, bác sĩ xác nhận/sửa nhãn, ghi chú, nhật ký truy cập.
- Xuất: báo cáo PDF (in), CSV chuỗi thời gian, CSV sự kiện, JSON, **HL7 FHIR R4** Bundle, dữ liệu ẩn danh cho nghiên cứu.

## Chạy cục bộ

```bash
npm install      # tự sao chép WASM của MediaPipe vào public/vendor
npm run dev      # http://localhost:5173
npm test         # 24 kiểm thử logic lõi
npm run build    # bản tĩnh trong dist/
```

Camera cần HTTPS hoặc `localhost`.

## Triển khai

Workflow `.github/workflows/deploy.yml` chạy kiểm thử, build và deploy lên **GitHub Pages** mỗi khi push vào `main`.
Bật Pages: *Settings → Pages → Source: GitHub Actions*. Nếu repo private, tài khoản GitHub miễn phí cần chuyển repo sang public để dùng Pages.

## Cấu trúc

```
src/core/        logic thuần, có kiểm thử: AU, phân loại cười/mếu, sự kiện, chỉ số lâm sàng, phân tích phiên
src/engine/      MediaPipe Face Landmarker, HSEmotion ONNX, chất lượng khung hình
src/ui/          màn hình trực tiếp, hồ sơ phiên, biểu đồ, avatar demo
src/storage.ts   IndexedDB
src/export.ts    CSV, FHIR, báo cáo, ẩn danh
tests/           Vitest
```

## Giới hạn

- AU được xấp xỉ từ blendshape MediaPipe; các model AU chuyên dụng (LibreFace, OpenFace 3.0) chưa có bản chạy trong trình duyệt.
- Ngưỡng là giá trị khởi đầu, cần hiệu chỉnh và kiểm định trên dữ liệu lâm sàng có nhãn chuyên gia FACS trước khi dùng thật.
- Chưa có máy chủ, SSO/RBAC và tích hợp EMR trực tiếp (FHIR hiện xuất ra tệp).
