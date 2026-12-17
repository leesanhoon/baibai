# BàiBài

Đồ án phân tích dữ liệu bài: xác suất Poker (Texas Hold'em) và Xì dách, sổ ghi bài bằng camera, và thí nghiệm "AI nhớ bài từ ván trước có đoán đúng không".

- Web: https://thanbai.tanninh.id.vn
- Tĩnh, chạy hết trên trình duyệt. Nhận bài bằng YOLOv8n (52 lớp, nguồn `qcxiong/playing-cards-yolov8` trên Hugging Face), xuất ONNX int8, chạy bằng onnxruntime-web.
- `site/engine.js`: đánh giá tay bài, Monte Carlo equity, outs, xác suất chính xác, xì dách (luật VN + quốc tế), mô hình xào GSR riffle, bộ đoán "nhớ bài" và chấm điểm.

## Kiểm thử
- `npm test`: kiểm logic (equity so với giá trị đã biết, outs, xì dách, mô phỏng xào).
- `PW_CORE=... CHROME=... [CAM=video.y4m] node test/e2e.cjs <url> <outdir>`: duyệt hết các màn và nhận bài qua camera giả.
