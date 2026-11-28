CREATE DATABASE CollegeDB;
USE CollegeDB;
CREATE TABLE Course (
    CourseID INT PRIMARY KEY,
    CourseName VARCHAR(100),
    CreditHours INT,
    Department VARCHAR(50)
);
INSERT INTO Course (CourseID, CourseName, CreditHours, Department)
VALUES
(1, 'Database Systems', 3, 'CS'),
(2, 'Programming Fundamentals', 4, 'CS'),
(3, 'Software Engineering', 3, 'SE'),
(4, 'Computer Networks', 3, 'CS'),
(5, 'Digital Logic Design', 4, 'CE'),
(6, 'Human Computer Interaction', 3, 'SE');
SELECT * FROM Course;
CREATE INDEX idx_department
ON Course(Department);
CREATE UNIQUE INDEX idx_coursename
ON Course (CourseName);
CREATE INDEX idx_department_credithours
ON Course (Department, CreditHours);
EXPLAIN
SELECT * FROM Course
WHERE Department = 'CS';
DROP INDEX idx_department
ON Course;
SHOW INDEX FROM Course;










