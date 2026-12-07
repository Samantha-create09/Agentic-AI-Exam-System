import {
    BrowserRouter,
    Routes,
    Route,
    Navigate,
    useLocation
} from "react-router-dom";

import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import AddSubject from "./pages/AddSubject";
import AddStudent from "./pages/AddStudent";
import CreateExam from "./pages/CreateExam";
import GenerateQuestions from "./pages/GenerateQuestions";
import SelectConcepts from "./pages/SelectConcepts";
import ReviewQuestions from "./pages/ReviewQuestions";
import PublishExam from "./pages/PublishExam";
import PublishedExams from "./pages/PublishedExams";
import Results from "./pages/Results";

function SubjectsRedirect() {
    const location = useLocation();
    return <Navigate to={`/add-subject${location.search || ""}`} replace />;
}

function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/" element={<Login />} />
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/add-subject" element={<AddSubject />} />
                <Route path="/add-student" element={<AddStudent />} />
                <Route path="/subjects" element={<SubjectsRedirect />} />
                <Route path="/create-exam" element={<CreateExam />} />
                <Route
                    path="/upload-material"
                    element={<Navigate to="/generate-questions" replace />}
                />
                <Route path="/generate-questions" element={<GenerateQuestions />} />
                <Route path="/select-concepts" element={<SelectConcepts />} />
                <Route path="/review-questions" element={<ReviewQuestions />} />
                <Route path="/publish-exam" element={<PublishExam />} />
                <Route path="/published-exams" element={<PublishedExams />} />
                <Route path="/results" element={<Results />} />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
        </BrowserRouter>
    );
}

export default App;
