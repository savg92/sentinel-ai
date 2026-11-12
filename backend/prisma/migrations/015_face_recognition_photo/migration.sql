-- Face photo on recognition: the AI service now returns a cropped JPEG of the
-- detected face, so the review queue can show who was seen and the operator
-- can promote that exact crop into a named profile in one step.
ALTER TABLE face_recognitions ADD COLUMN crop_path VARCHAR(500) NULL;
